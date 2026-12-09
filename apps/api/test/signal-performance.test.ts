import { describe, expect, it } from 'vitest';
import { countRows, createSignal, get, send, setup, SECRET, type Ctx } from './helpers.js';

const close = (ctx: Ctx, id: string, body: unknown) => send(ctx, 'POST', `/api/admin/signals/${id}/close`, ctx.cookies.admin, body);
const perf = (ctx: Ctx, qs = '', cookie?: string) => get(ctx, `/api/performance${qs ? `?${qs}` : ''}`, cookie);
const ledger = (ctx: Ctx, qs = '', cookie?: string) => get(ctx, `/api/performance/signals${qs ? `?${qs}` : ''}`, cookie);
const BUY = { direction: 'buy', entry: 100, stopLoss: 90, takeProfit1: 120, takeProfit2: 130, takeProfit3: 150 };
const SELL = { direction: 'sell', entry: 100, stopLoss: 110, takeProfit1: 80, takeProfit2: 70, takeProfit3: 60 };

interface Spec { over?: Record<string, unknown>; at: string; close?: Record<string, unknown> }
/** Publishes a signal, records its outcome (if any) and backdates its publication, so periods can be tested. */
async function mk(ctx: Ctx, spec: Spec) {
  const s = await createSignal(ctx, { ...BUY, visibility: 'free', timeframe: 'H1', asset: 'XAUUSD', ...spec.over });
  if (spec.close) { const r = await close(ctx, s.id, spec.close); if (r.statusCode !== 200) throw new Error(r.body); }
  await ctx.db.query('update signals set created_at = $2 where id = $1', [s.id, new Date(spec.at)]);
  return s;
}

/**
 * 19 signals, every figure below worked out by hand:
 *   XAUUSD buy H1 free   : 7 TP1 hits (Jan 10, Jan 20, Jan 31 23:59:59, Feb 1 00:00:00, Feb 10, Feb 20, Feb 28 23:59:59)  + manual +30, manual -10, manual with no pips (Mar 6-8)
 *   EURUSD sell H4 prem. : 4 stop-loss hits (Mar 1 00:00:00, Mar 2, Mar 3, Mar 4)
 *   GBPUSD buy M15 prem. : 1 breakeven (Mar 5)
 *   BTC/USD buy D1 prem. : 2 open (Mar 9, Mar 10)
 *   EURUSD buy           : 1 cancelled (Mar 11), 1 expired (Mar 12)
 * => wins 8, losses 5, breakeven 1, unscored 1, open 2, cancelled 1, expired 1; scored 14; completed 15; eligible 19; win rate 8/14 = 57.1
 */
async function seed(ctx: Ctx) {
  const tpDates = ['2026-01-10T10:00:00Z', '2026-01-20T10:00:00Z', '2026-01-31T23:59:59Z', '2026-02-01T00:00:00Z', '2026-02-10T10:00:00Z', '2026-02-20T10:00:00Z', '2026-02-28T23:59:59Z'];
  for (const at of tpDates) await mk(ctx, { at, close: { result: 'tp_hit', tpLevel: 1, pips: 200 } });
  const slDates = ['2026-03-01T00:00:00Z', '2026-03-02T10:00:00Z', '2026-03-03T10:00:00Z', '2026-03-04T10:00:00Z'];
  for (const at of slDates) await mk(ctx, { at, over: { ...SELL, asset: 'EURUSD', timeframe: 'H4', visibility: 'premium' }, close: { result: 'sl_hit', pips: -100 } });
  await mk(ctx, { at: '2026-03-05T10:00:00Z', over: { asset: 'GBPUSD', timeframe: 'M15', visibility: 'premium' }, close: { result: 'breakeven' } });
  await mk(ctx, { at: '2026-03-06T10:00:00Z', close: { result: 'closed_manual', pips: 30 } });
  await mk(ctx, { at: '2026-03-07T10:00:00Z', close: { result: 'closed_manual', pips: -10 } });
  await mk(ctx, { at: '2026-03-08T10:00:00Z', close: { result: 'closed_manual' } });
  for (const at of ['2026-03-09T10:00:00Z', '2026-03-10T10:00:00Z']) await mk(ctx, { at, over: { asset: 'BTC/USD', timeframe: 'D1', visibility: 'premium' } });
  await mk(ctx, { at: '2026-03-11T10:00:00Z', over: { asset: 'EURUSD' }, close: { result: 'cancelled' } });
  await mk(ctx, { at: '2026-03-12T10:00:00Z', over: { asset: 'EURUSD' }, close: { result: 'expired' } });
}

describe('the track-record summary', () => {
  it('is public and counts every bucket exactly, with the win rate over its stated denominator', async () => {
    const ctx = await setup();
    await seed(ctx);
    const res = await perf(ctx); // no session at all
    expect(res.statusCode).toBe(200);
    const s = res.json().summary;
    expect(s).toMatchObject({ eligible: 19, win: 8, loss: 5, breakeven: 1, unscored: 1, open: 2, cancelled: 1, expired: 1, completed: 15, scored: 14, winRate: 57.1, sufficient: true });
    expect(s.eligible).toBe(s.completed + s.open + s.cancelled + s.expired);
    expect(s.eligible).toBe(await countRows(ctx, 'signals'));
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });

  it('computes planned reward-to-risk over everything published, and realized R only where it can be stated', async () => {
    const ctx = await setup();
    await seed(ctx);
    const s = (await perf(ctx)).json().summary;
    expect(s.plannedRR).toEqual({ value: 2, n: 19 }); // every signal: 20 / 10
    // 7 TP1 hits (+2R each) + 4 stop hits (-1R each) + 1 breakeven (0R) over 12 signals; the two manual closes have no exit price
    expect(s.realizedR).toEqual({ value: 0.83, n: 12, unavailable: 2 });
  });

  it('serves the methodology from the same code that does the sums, including the disclaimer', async () => {
    const ctx = await setup();
    const m = (await perf(ctx)).json().methodology;
    expect(m.version).toBe('1.0');
    expect(m.minScored).toBe(10);
    expect(m.winRate.formula).toMatch(/breakevens/);
    expect(m.outcomes).toHaveLength(7);
    expect(m.disclaimer).toMatch(/does not guarantee future results/);
    expect(m.notCalculated.join(' ')).toMatch(/pips/);
  });

  it('is empty and honest with no signals at all', async () => {
    const ctx = await setup();
    const r = (await perf(ctx)).json();
    expect(r.summary).toMatchObject({ eligible: 0, win: 0, loss: 0, completed: 0, scored: 0, winRate: null, sufficient: false, plannedRR: { value: null, n: 0 }, realizedR: { value: null, n: 0 } });
    expect(r).toMatchObject({ byAsset: [], byMonth: [], byDirection: [], byVisibility: [], assets: [] });
    expect((await ledger(ctx)).json()).toMatchObject({ signals: [], total: 0, hasMore: false });
  });

  it('flags a small sample as insufficient instead of dressing it up', async () => {
    const ctx = await setup();
    for (let i = 0; i < 9; i++) await mk(ctx, { at: '2026-02-01T10:00:00Z', close: { result: 'tp_hit', tpLevel: 1 } });
    for (let i = 0; i < 30; i++) await mk(ctx, { at: '2026-02-02T10:00:00Z' }); // thirty open signals do not make a sample
    const s = (await perf(ctx)).json().summary;
    expect(s).toMatchObject({ scored: 9, open: 30, winRate: 100, sufficient: false });
    await mk(ctx, { at: '2026-02-03T10:00:00Z', close: { result: 'sl_hit' } });
    expect((await perf(ctx)).json().summary).toMatchObject({ scored: 10, winRate: 90, sufficient: true });
  });

  it('counts a signal that is still open as open, never as a result, and a closed one only once it closes', async () => {
    const ctx = await setup();
    const s = await mk(ctx, { at: '2026-02-01T10:00:00Z' });
    expect((await perf(ctx)).json().summary).toMatchObject({ eligible: 1, open: 1, scored: 0, winRate: null });
    await close(ctx, s.id, { result: 'sl_hit' });
    expect((await perf(ctx)).json().summary).toMatchObject({ eligible: 1, open: 0, loss: 1, scored: 1, winRate: 0 });
  });
});

describe('periods and filters', () => {
  it('selects by publication day with both ends included in full', async () => {
    const ctx = await setup();
    await seed(ctx);
    const n = async (qs: string) => (await perf(ctx, qs)).json().summary.eligible as number;
    expect(await n('to=2026-01-31')).toBe(3); // includes the signal published at 23:59:59 on the last day
    expect(await n('from=2026-02-01&to=2026-02-28')).toBe(4); // includes 00:00:00 on the first day and 23:59:59 on the last; excludes 1 March 00:00:00
    expect(await n('from=2026-03-01&to=2026-03-01')).toBe(1);
    expect(await n('from=2026-03-01')).toBe(12);
    expect(await n('from=2030-01-01')).toBe(0);
    expect((await perf(ctx, 'from=2026-02-01&to=2026-02-28')).json().summary).toMatchObject({ win: 4, scored: 4, winRate: 100, sufficient: false });
  });

  it('filters by instrument, direction, timeframe and free/premium, and the numbers follow', async () => {
    const ctx = await setup();
    await seed(ctx);
    const s = async (qs: string) => (await perf(ctx, qs)).json().summary;
    expect(await s('asset=XAUUSD')).toMatchObject({ eligible: 10, win: 8, loss: 1, unscored: 1, scored: 9, winRate: 88.9, sufficient: false });
    expect(await s('direction=sell')).toMatchObject({ eligible: 4, loss: 4, winRate: 0 });
    expect(await s('timeframe=H4')).toMatchObject({ eligible: 4 });
    expect(await s('visibility=premium')).toMatchObject({ eligible: 7, loss: 4, breakeven: 1, open: 2 });
    expect(await s('visibility=free')).toMatchObject({ eligible: 12 });
    expect(await s('asset=XAUUSD&direction=sell')).toMatchObject({ eligible: 0, winRate: null });
    expect((await s('asset=NOPE'))).toMatchObject({ eligible: 0 });
  });

  it('breaks the same total down by instrument, direction, free/premium and month, and every breakdown adds up', async () => {
    const ctx = await setup();
    await seed(ctx);
    const r = (await perf(ctx)).json();
    const total = r.summary.eligible;
    for (const key of ['byAsset', 'byDirection', 'byVisibility', 'byMonth']) expect(r[key].reduce((n: number, g: { eligible: number }) => n + g.eligible, 0), key).toBe(total);
    expect(r.byMonth.map((g: { key: string; eligible: number }) => [g.key, g.eligible])).toEqual([['2026-01', 3], ['2026-02', 4], ['2026-03', 12]]);
    expect(r.byAsset.map((g: { key: string; eligible: number }) => [g.key, g.eligible])).toEqual([['XAUUSD', 10], ['EURUSD', 6], ['BTC/USD', 2], ['GBPUSD', 1]]);
    expect(r.byAsset[0]).toMatchObject({ key: 'XAUUSD', win: 8, loss: 1, unscored: 1, winRate: 88.9 });
    expect(r.byDirection.map((g: { key: string; eligible: number }) => g.key).sort()).toEqual(['buy', 'sell']);
    expect(r.assets).toEqual(['BTC/USD', 'EURUSD', 'GBPUSD', 'XAUUSD']);
    // filters do not change the filter dropdown's list of instruments
    expect((await perf(ctx, 'asset=XAUUSD')).json().assets).toEqual(r.assets);
    expect((await perf(ctx, 'asset=XAUUSD')).json().filters).toMatchObject({ asset: 'XAUUSD', from: null });
  });

  it.each(['from=2026-13-01', 'to=yesterday', 'from=2026-03-01&to=2026-02-01', 'asset=bad%20asset!', 'direction=up', 'timeframe=H9', 'visibility=vip'])('rejects %s', async (qs) => {
    const ctx = await setup();
    expect((await perf(ctx, qs)).statusCode).toBe(400);
  });
});

describe('realized R with real edits', () => {
  it('measures a moved stop against the ORIGINAL risk and plans from the levels as first published', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, { ...BUY, visibility: 'free' });
    await send(ctx, 'PATCH', `/api/admin/signals/${s.id}`, ctx.cookies.admin, { stopLoss: 95 });
    await new Promise((r) => setTimeout(r, 5));
    await send(ctx, 'PATCH', `/api/admin/signals/${s.id}`, ctx.cookies.admin, { takeProfit1: 140 });
    await close(ctx, s.id, { result: 'sl_hit', pips: -50 });
    const r = (await perf(ctx)).json().summary;
    expect(r.plannedRR).toEqual({ value: 2, n: 1 }); // 20 / 10 as first published, not 40 / 5
    expect(r.realizedR).toEqual({ value: -0.5, n: 1, unavailable: 0 }); // (95 - 100) / 10
  });

  it('declines to state R for a signal whose entry was changed after publishing, and says so', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, { ...BUY, visibility: 'free' });
    await send(ctx, 'PATCH', `/api/admin/signals/${s.id}`, ctx.cookies.admin, { entry: 101 });
    await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1 });
    const r = (await perf(ctx)).json().summary;
    expect(r).toMatchObject({ win: 1, scored: 1 });
    expect(r.realizedR).toEqual({ value: null, n: 0, unavailable: 1 });
  });
});

describe('missing or incomplete data', () => {
  it('copes with legacy rows: no first take profit, no result, and a manual close without pips', async () => {
    const ctx = await setup();
    const id = ctx.users.admin.id;
    const ins = (cols: string, vals: string) => ctx.db.query(`insert into signals (id, asset, direction, timeframe, entry, stop_loss, risk_level, visibility, created_by, created_at, ${cols}) values (gen_random_uuid(), 'XAUUSD', 'buy', 'H1', 100, 90, 'low', 'free', '${id}', '2026-02-01T10:00:00Z', ${vals})`);
    await ins('take_profit_1, status, result, tp_level', "null, 'closed', 'tp_hit', 1");
    await ins('take_profit_1, status, result', "120, 'closed', null");
    await ins('take_profit_1, status, result', "120, 'closed', 'closed_manual'");
    const res = await perf(ctx);
    expect(res.statusCode).toBe(200);
    const s = res.json().summary;
    expect(s).toMatchObject({ eligible: 3, win: 1, unscored: 2, scored: 1, winRate: 100 });
    expect(s.plannedRR.n).toBe(2); // the row with no take profit is left out of the average rather than guessed
    expect(s.realizedR.unavailable).toBe(1);
  });

  it('reports records whose pips contradict their result rather than hiding them', async () => {
    const ctx = await setup();
    const id = ctx.users.admin.id;
    await ctx.db.query(`insert into signals (id, asset, direction, timeframe, entry, stop_loss, take_profit_1, risk_level, visibility, status, result, tp_level, pips, created_by) values (gen_random_uuid(), 'X', 'buy', 'H1', 100, 90, 120, 'low', 'free', 'closed', 'tp_hit', 1, -40, '${id}')`);
    expect((await perf(ctx)).json().summary).toMatchObject({ win: 1, inconsistent: 1 });
  });
});

describe('corrections are visible in the numbers and on the record', () => {
  it('moves the signal between buckets, counts it as corrected, and marks it in the ledger', async () => {
    const ctx = await setup();
    const first = await mk(ctx, { at: '2026-02-01T10:00:00Z', close: { result: 'tp_hit', tpLevel: 1 } });
    await mk(ctx, { at: '2026-02-02T10:00:00Z', close: { result: 'tp_hit', tpLevel: 1 } });
    expect((await perf(ctx)).json().summary).toMatchObject({ win: 2, loss: 0, corrected: 0 });
    await send(ctx, 'POST', `/api/admin/signals/${first.id}/correct-outcome`, ctx.cookies.admin, { result: 'sl_hit', reason: 'Recorded the wrong level hit' });
    expect((await perf(ctx)).json().summary).toMatchObject({ win: 1, loss: 1, scored: 2, winRate: 50, corrected: 1 });
    const rows = (await ledger(ctx)).json().signals as { id: string; corrected: boolean; outcome: string }[];
    expect(rows.find((r) => r.id === first.id)).toMatchObject({ corrected: true, outcome: 'loss' });
    expect(rows.filter((r) => r.corrected)).toHaveLength(1);
  });
});

describe('the signal ledger', () => {
  it('lists signals newest outcome first, pages without gaps or repeats, and agrees with the summary', async () => {
    const ctx = await setup();
    await seed(ctx);
    const all = (await ledger(ctx, 'limit=50')).json();
    expect(all).toMatchObject({ total: 19, hasMore: false });
    const stamp = (r: { resultAt: string | null; closedAt: string | null; createdAt: string }) => new Date(r.resultAt ?? r.closedAt ?? r.createdAt).getTime();
    const times = all.signals.map(stamp);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    const pages = [];
    for (let offset = 0; offset < 19; offset += 7) pages.push(...(await ledger(ctx, `limit=7&offset=${offset}`)).json().signals);
    expect(pages.map((r: { id: string }) => r.id)).toEqual(all.signals.map((r: { id: string }) => r.id));
    expect((await ledger(ctx, 'limit=7&offset=14')).json()).toMatchObject({ hasMore: false, total: 19 });
    expect((await ledger(ctx, 'limit=7&offset=0')).json().hasMore).toBe(true);
    // each outcome filter returns exactly what the summary counted
    const s = (await perf(ctx)).json().summary;
    for (const o of ['win', 'loss', 'breakeven', 'unscored', 'open', 'cancelled', 'expired'] as const)
      expect((await ledger(ctx, `outcome=${o}`)).json().total, o).toBe(s[o]);
  });

  it('shows visitors and free members only what the feed already shows for premium signals, and the level-based numbers only for signals they may see', async () => {
    const ctx = await setup();
    await seed(ctx);
    for (const cookie of [undefined, ctx.cookies.free]) {
      const res = await ledger(ctx, 'limit=50', cookie);
      const rows = res.json().signals as Record<string, unknown>[];
      const premium = rows.filter((r) => r.visibility === 'premium');
      const free = rows.filter((r) => r.visibility === 'free');
      expect(premium.length).toBe(7);
      for (const r of premium) {
        expect(r.locked).toBe(true);
        for (const k of ['pips', 'tpLevel', 'plannedRR', 'realizedR', 'entry', 'stopLoss', 'takeProfits', 'analysis']) expect(r, k).not.toHaveProperty(k);
      }
      for (const r of free) expect(r).toMatchObject({ locked: false, plannedRR: 2 });
      expect(free.find((r) => r.result === 'tp_hit')).toMatchObject({ realizedR: 2, tpLevel: 1, pips: 200 });
      // nothing premium or personal leaks anywhere in the body
      for (const secret of [SECRET.analysis, SECRET.teaser, ctx.users.admin.id, ctx.users.admin.email, 'created_by', 'storage']) expect(res.body.includes(String(secret)), String(secret)).toBe(false);
    }
    const member = (await ledger(ctx, 'limit=50&visibility=premium&outcome=loss', ctx.cookies.premium)).json().signals;
    expect(member).toHaveLength(4);
    for (const r of member) expect(r).toMatchObject({ locked: false, realizedR: -1, pips: -100, outcome: 'loss' });
  });

  it('never includes the analysis or images of any signal, even for people who may see it', async () => {
    const ctx = await setup();
    await seed(ctx);
    const res = await ledger(ctx, 'limit=50', ctx.cookies.admin);
    for (const k of ['analysis', 'teaser', 'entry', 'stopLoss', 'images']) expect(res.body.includes(`"${k}"`), k).toBe(false);
    expect(res.headers['cache-control']).toBe('private, no-cache');
  });

  it.each(['outcome=maybe', 'limit=0', 'limit=51', 'offset=-1', 'from=2026-03-01&to=2026-01-01'])('rejects %s', async (qs) => {
    const ctx = await setup();
    expect((await ledger(ctx, qs)).statusCode).toBe(400);
  });
});

describe('limits and integrity', () => {
  it('rate limits both public endpoints', async () => {
    const ctx = await setup({ PERFORMANCE_REQUESTS_PER_MINUTE: '3' });
    const a = [];
    for (let i = 0; i < 5; i++) a.push((await perf(ctx)).statusCode);
    expect(a).toEqual([200, 200, 200, 429, 429]);
    const b = [];
    for (let i = 0; i < 4; i++) b.push((await ledger(ctx)).statusCode);
    expect(b).toEqual([200, 200, 200, 429]);
  });

  it('cannot be changed through these endpoints: they only read', async () => {
    const ctx = await setup();
    await seed(ctx);
    const before = await countRows(ctx, 'signals');
    for (const url of ['/api/performance', '/api/performance/signals'])
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const)
        expect([404, 405], `${method} ${url}`).toContain((await ctx.app.inject({ method, url, headers: { cookie: ctx.cookies.admin }, payload: { result: 'tp_hit' } })).statusCode);
    expect(await countRows(ctx, 'signals')).toBe(before);
  });

  it('ordinary members cannot alter official results by any route', async () => {
    const ctx = await setup();
    const s = await mk(ctx, { at: '2026-02-01T10:00:00Z', over: { visibility: 'free' } });
    for (const role of ['free', 'premium', 'moderator'] as const) {
      for (const [m, u] of [['PATCH', `/api/admin/signals/${s.id}`], ['POST', `/api/admin/signals/${s.id}/close`], ['POST', `/api/admin/signals/${s.id}/correct-outcome`], ['POST', `/api/admin/signals/${s.id}/entry-reached`]] as const)
        expect((await ctx.app.inject({ method: m, url: u, headers: { cookie: ctx.cookies[role] }, payload: { result: 'tp_hit', tpLevel: 1, reason: 'sneaky', stopLoss: 1 } })).statusCode, `${role} ${m} ${u}`).toBe(403);
    }
    expect((await perf(ctx)).json().summary).toMatchObject({ open: 1, win: 0 });
  });
});
