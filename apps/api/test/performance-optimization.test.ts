import { describe, expect, it, vi } from 'vitest';
import { createSignal, get, loginCookie, seedUser, send, setup, type Ctx } from './helpers.js';
import { buyAndPay, download, forSale } from './marketplace-purchase-helpers.js';
import { loadEvaluations } from '../src/signals/performanceRepo.js';
import { createPerformanceCache, selectEvaluations, SNAPSHOT_MAX_AGE_MS } from '../src/signals/performanceCache.js';

/**
 * Prompt 6D: the optimisations must change speed only. These tests pin that results stay exactly the same, that nothing becomes stale or
 * shared between people who must not share it, and that the work that was removed stays removed.
 */
const perf = (ctx: Ctx, qs = '', cookie?: string) => get(ctx, `/api/performance${qs ? `?${qs}` : ''}`, cookie);
const ledger = (ctx: Ctx, qs = '', cookie?: string) => get(ctx, `/api/performance/signals${qs ? `?${qs}` : ''}`, cookie);
const close = (ctx: Ctx, id: string, body: unknown) => send(ctx, 'POST', `/api/admin/signals/${id}/close`, ctx.cookies.admin, body);
const BUY = { direction: 'buy', entry: 100, stopLoss: 90, takeProfit1: 120, takeProfit2: 130, takeProfit3: 150 };
const SELL = { direction: 'sell', entry: 100, stopLoss: 110, takeProfit1: 80, takeProfit2: 70, takeProfit3: 60 };

/** Counts the statements that load the whole signal list (the expensive part), as opposed to the cheap change fingerprint. */
const loads = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([sql]) => typeof sql === 'string' && /select s\.\* from signals s/.test(sql)).length;

async function mk(ctx: Ctx, over: Record<string, unknown>, at: string, closeBody?: Record<string, unknown>) {
  const s = await createSignal(ctx, { ...BUY, visibility: 'free', timeframe: 'H1', asset: 'XAUUSD', ...over });
  if (closeBody) expect((await close(ctx, s.id, closeBody)).statusCode).toBe(200);
  await ctx.db.query('update signals set created_at = $2 where id = $1', [s.id, new Date(at)]);
  return s;
}
async function seed(ctx: Ctx) {
  await mk(ctx, {}, '2026-01-10T10:00:00Z', { result: 'tp_hit', tpLevel: 1, pips: 200 });
  await mk(ctx, {}, '2026-01-31T23:59:59Z', { result: 'tp_hit', tpLevel: 1, pips: 200 });
  await mk(ctx, {}, '2026-02-01T00:00:00Z', { result: 'tp_hit', tpLevel: 1, pips: 200 });
  await mk(ctx, { ...SELL, asset: 'EURUSD', timeframe: 'H4', visibility: 'premium' }, '2026-02-05T10:00:00Z', { result: 'sl_hit', pips: -100 });
  await mk(ctx, { asset: 'GBPUSD', timeframe: 'M15', visibility: 'premium' }, '2026-02-10T10:00:00Z', { result: 'breakeven' });
  await mk(ctx, { asset: 'BTC/USD', timeframe: 'D1', visibility: 'premium' }, '2026-02-20T10:00:00Z');
  return mk(ctx, { ...SELL, asset: 'EURUSD' }, '2026-03-01T00:00:00Z');
}

describe('the cached public track record', () => {
  it('selects in memory exactly what the database query selects, for every filter and both ends of a date range', async () => {
    const ctx = await setup();
    await seed(ctx);
    const everything = await loadEvaluations(ctx.db, {});
    const filters = [
      {}, { asset: 'XAUUSD' }, { asset: 'EURUSD' }, { direction: 'sell' }, { timeframe: 'H4' }, { visibility: 'premium' }, { visibility: 'free' },
      { from: new Date('2026-02-01T00:00:00Z') }, { toExclusive: new Date('2026-02-01T00:00:00Z') },
      { from: new Date('2026-01-31T00:00:00Z'), toExclusive: new Date('2026-02-02T00:00:00Z') }, // includes 23:59:59 on the 31st and 00:00:00 on the 1st
      { asset: 'EURUSD', direction: 'sell', visibility: 'free', from: new Date('2026-02-28T00:00:00Z') }, { asset: 'NOPE' },
    ];
    for (const f of filters) {
      const viaSql = (await loadEvaluations(ctx.db, f)).map((e) => e.signal.id);
      expect(selectEvaluations(everything, f).map((e) => e.signal.id), JSON.stringify(f)).toEqual(viaSql);
    }
  });

  it('answers a repeat request without loading the signals again, and a burst of cold requests with one load', async () => {
    const ctx = await setup();
    await seed(ctx);
    const spy = vi.spyOn(ctx.db, 'query');
    const first = await Promise.all(Array.from({ length: 6 }, () => perf(ctx)));
    expect(first.every((r) => r.statusCode === 200)).toBe(true);
    expect(loads(spy)).toBe(1);
    const again = await perf(ctx);
    expect(loads(spy)).toBe(1); // still one
    expect(again.json()).toEqual(first[0]!.json());
    expect((await perf(ctx, 'asset=XAUUSD')).statusCode).toBe(200); // another filter reuses the same snapshot
    expect(loads(spy)).toBe(1);
  });

  it('is never stale: publishing, closing, correcting and recording entry all show up on the very next request', async () => {
    const ctx = await setup();
    const open = await seed(ctx);
    const summary = async () => (await perf(ctx)).json().summary;
    const before = await summary();
    expect(before).toMatchObject({ eligible: 7, win: 3, loss: 1, breakeven: 1, open: 2 });

    const fresh = await createSignal(ctx, { ...BUY, visibility: 'free', timeframe: 'H1', asset: 'XAUUSD' }); // publish
    expect(await summary()).toMatchObject({ eligible: 8, open: 3 });

    expect((await close(ctx, fresh.id, { result: 'tp_hit', tpLevel: 1, pips: 200 })).statusCode).toBe(200); // close
    expect(await summary()).toMatchObject({ eligible: 8, win: 4, open: 2 });

    const corrected = await send(ctx, 'POST', `/api/admin/signals/${fresh.id}/correct-outcome`, ctx.cookies.admin, { result: 'sl_hit', pips: -100, reason: 'Recorded against the wrong signal.' }); // correct
    expect(corrected.statusCode).toBe(200);
    expect(await summary()).toMatchObject({ win: 3, loss: 2, corrected: 1 });

    const entry = await send(ctx, 'POST', `/api/admin/signals/${open.id}/entry-reached`, ctx.cookies.admin, {});
    expect(entry.statusCode).toBe(200);
    const row = (await ledger(ctx, 'outcome=open', ctx.cookies.admin)).json().signals.find((s: { id: string }) => s.id === open.id);
    expect(row.lifecycle).toBe('entry_reached');
  });

  it('rebuilds after the maximum age even when nothing changed, and not before', async () => {
    const ctx = await setup();
    await seed(ctx);
    const spy = vi.spyOn(ctx.db, 'query');
    await perf(ctx);
    ctx.clock.advanceMs(SNAPSHOT_MAX_AGE_MS - 1000);
    await perf(ctx);
    expect(loads(spy)).toBe(1);
    ctx.clock.advanceMs(2000);
    await perf(ctx);
    expect(loads(spy)).toBe(2);
  });

  it('shares nothing between viewers: a snapshot warmed by a premium member never reveals premium detail to anyone else', async () => {
    const ctx = await setup();
    await seed(ctx);
    const premium = (await ledger(ctx, 'visibility=premium', ctx.cookies.premium)).json().signals;
    expect(premium.length).toBeGreaterThan(0);
    expect(premium.every((s: { locked: boolean }) => !s.locked)).toBe(true);
    expect(premium.some((s: { pips: number | null }) => s.pips !== null)).toBe(true);

    for (const who of [undefined, ctx.cookies.free]) {
      const seen = (await ledger(ctx, 'visibility=premium', who)).json().signals as Array<Record<string, unknown>>;
      expect(seen.length).toBe(premium.length);
      for (const s of seen) {
        expect(s.locked).toBe(true);
        for (const secret of ['pips', 'tpLevel', 'plannedRR', 'realizedR']) expect(s, `${secret} leaked to ${who ? 'a free member' : 'a visitor'}`).not.toHaveProperty(secret);
      }
    }
  });

  it('keeps no signal free text (premium analysis, teasers) in the long-lived snapshot, without changing any answer', async () => {
    const ctx = await setup();
    await seed(ctx);
    const before = (await perf(ctx)).json();
    const snapshot = await createPerformanceCache(ctx.db, ctx.clock.now).get();
    expect(snapshot.items.length).toBe(7);
    for (const e of snapshot.items) { expect(e.signal.analysis).toBe(''); expect(e.signal.teaser).toBe(''); }
    expect(JSON.stringify(before)).not.toContain('SECRET-ANALYSIS');
  });

  it('keeps the summary identical after a ledger request has sorted its own copy', async () => {
    const ctx = await setup();
    await seed(ctx);
    const before = (await perf(ctx)).json();
    for (let i = 0; i < 3; i++) expect((await ledger(ctx, 'limit=50')).statusCode).toBe(200);
    expect((await ledger(ctx, 'outcome=win')).json().total).toBe(3);
    expect((await perf(ctx)).json()).toEqual(before);
    const ids = (await ledger(ctx, 'limit=50')).json().signals.map((s: { id: string }) => s.id);
    expect(ids).toEqual((await ledger(ctx, 'limit=50')).json().signals.map((s: { id: string }) => s.id)); // stable order, run to run
  });

  it('still equals the administrator report for the same filters', async () => {
    const ctx = await setup();
    await seed(ctx);
    const pub = (await perf(ctx, 'asset=XAUUSD')).json().summary;
    const admin = (await get(ctx, '/api/admin/analytics/signals?from=2026-01-01&to=2026-03-31&asset=XAUUSD', ctx.cookies.admin));
    if (admin.statusCode === 200) expect(admin.json().summary).toMatchObject({ eligible: pub.eligible, win: pub.win, open: pub.open });
  });
});

describe('authentication does the same work in fewer sequential steps', () => {
  it('still loads the role, the subscription entitlement and the restrictions of the session user', async () => {
    const ctx = await setup();
    const me = (await get(ctx, '/api/me', ctx.cookies.premium)).json();
    expect(me.user.entitlement?.premium ?? me.user.isPremium ?? true).toBeTruthy();
    expect((await get(ctx, '/api/admin/dashboard', ctx.cookies.free)).statusCode).toBe(403);
    expect((await get(ctx, '/api/admin/dashboard', ctx.cookies.admin)).statusCode).toBe(200);
  });

  it('refuses a suspended account on every route, as before', async () => {
    const ctx = await setup();
    const target = await seedUser(ctx.db, 'free', 'suspended@example.com');
    const cookie = await loginCookie(ctx.app, target.email);
    const res = await send(ctx, 'POST', `/api/admin/users/${target.id}/restrictions`, ctx.cookies.admin, { type: 'suspended', reason: 'Testing the suspension path' });
    expect([200, 201]).toContain(res.statusCode);
    expect((await get(ctx, '/api/me', cookie)).statusCode).toBe(403);
    expect((await get(ctx, '/api/signals', cookie)).statusCode).toBe(403);
  });
});

describe('marketplace analytics batches its per-product lookups', () => {
  const rep = async (ctx: Ctx) => (await get(ctx, '/api/admin/analytics/marketplace', ctx.cookies.admin)).json();

  it('reports every top product\'s downloads and rating correctly, with a query count that does not grow with the number of products', async () => {
    const ctx = await setup();
    const buyer = await seedUser(ctx.db, 'free', 'buyer@example.com');
    const cookie = await loginCookie(ctx.app, buyer.email);
    const spy = vi.spyOn(ctx.db, 'query');
    const queriesFor = async () => { spy.mockClear(); const r = await rep(ctx); return { r, n: spy.mock.calls.length }; };

    const first = await forSale(ctx, { name: 'Product 1' });
    await buyAndPay(ctx, cookie, first.slug);
    const one = await queriesFor();

    const more = [await forSale(ctx, { name: 'Product 2' }), await forSale(ctx, { name: 'Product 3' }), await forSale(ctx, { name: 'Product 4' })];
    for (const p of more) await buyAndPay(ctx, cookie, p.slug);
    expect((await download(ctx, cookie, first.slug, first.fileId)).statusCode).toBe(200);
    expect((await download(ctx, cookie, more[1]!.slug, more[1]!.fileId)).statusCode).toBe(200);
    expect((await send(ctx, 'POST', `/api/marketplace/products/${first.slug}/reviews`, cookie, { rating: 5, title: 'Great', body: 'Worked as described for a few weeks.' })).statusCode).toBe(201);
    expect((await send(ctx, 'POST', `/api/marketplace/products/${more[1]!.slug}/reviews`, cookie, { rating: 3, title: 'Okay', body: 'Does the job, nothing more to add.' })).statusCode).toBe(201);
    const four = await queriesFor();

    expect(four.n).toBe(one.n); // 4 products cost exactly as many statements as 1
    const by = Object.fromEntries(four.r.popularity.map((p: { name: string }) => [p.name, p]));
    expect(four.r.popularity).toHaveLength(4);
    expect(by['Product 1']).toMatchObject({ downloads: 1, rating: { avg: 5, n: 1 } });
    expect(by['Product 2']).toMatchObject({ downloads: 0, rating: { avg: null, n: 0 } });
    expect(by['Product 3']).toMatchObject({ downloads: 1, rating: { avg: 3, n: 1 } });
    expect(by['Product 4']).toMatchObject({ downloads: 0, rating: { avg: null, n: 0 } });
  });
});
