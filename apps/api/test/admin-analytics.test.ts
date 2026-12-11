import { describe, expect, it } from 'vitest';
import { countRows, createSignal, deliver, get, loginCookie, pay, row, seedUser, send, setup, startPayment, type Ctx } from './helpers.js';
import { buyAndPay, download, forSale, startBuy, settle } from './marketplace-purchase-helpers.js';

const A = '/api/admin/analytics';
const NOW = '2026-04-15T12:00:00.000Z';
/** Every test runs "today" = 15 April 2026 so ranges, boundaries and "not in the future" are deterministic. */
async function fresh(env: Record<string, string> = {}) {
  const ctx = await setup({ CHAT_WRITES_PER_MINUTE: '10000', ...env });
  ctx.clock.current = new Date(NOW);
  return ctx;
}
const rep = async (ctx: Ctx, kind: string, qs = '') => {
  const res = await get(ctx, `${A}/${kind}${qs ? `?${qs}` : ''}`, ctx.cookies.admin);
  if (res.statusCode !== 200) throw new Error(`${kind}?${qs} -> ${res.statusCode} ${res.body}`);
  return res.json();
};
const KINDS = ['users', 'revenue', 'signals', 'marketplace', 'community'];
const MARCH = 'from=2026-03-01&to=2026-03-31';
const member = async (ctx: Ctx, name: string) => {
  const u = await seedUser(ctx.db, 'free', `${name}@example.com`);
  return { id: u.id, cookie: await loginCookie(ctx.app, `${name}@example.com`) };
};
/** In production a payment's created_at (database clock) and the app clock are the same instant; in tests only the app clock moves. */
const align = (ctx: Ctx) => ctx.db.query('update payments set created_at = $1 where created_at > $1', [ctx.clock.now()]);
const backdate = (ctx: Ctx, table: string, col: string, id: string, at: string) => ctx.db.query(`update ${table} set ${col} = $2 where id = $1`, [id, new Date(at)]);

describe('analytics: access control and validation', () => {
  it('rejects visitors with 401 and every non-admin role with 403 on every report', async () => {
    const ctx = await fresh();
    for (const k of KINDS) {
      expect((await ctx.app.inject({ method: 'GET', url: `${A}/${k}` })).statusCode, `visitor ${k}`).toBe(401);
      for (const role of ['free', 'premium', 'moderator'] as const) expect((await get(ctx, `${A}/${k}`, ctx.cookies[role])).statusCode, `${role} ${k}`).toBe(403);
      expect((await get(ctx, `${A}/${k}`, ctx.cookies.admin)).statusCode, `admin ${k}`).toBe(200);
    }
  });

  it('validates dates, intervals and filters on every report', async () => {
    const ctx = await fresh();
    const bad = ['from=yesterday', 'to=2026-13-40', 'from=2026-03-31&to=2026-03-01', 'to=2026-04-16', 'from=2025-01-01&to=2026-04-15', 'interval=week',
      'from=2026-01-01&to=2026-04-15&interval=day', 'from=2026-03-01&to=2026-03-01&interval=hour'];
    for (const k of KINDS) for (const qs of bad) expect((await get(ctx, `${A}/${k}?${qs}`, ctx.cookies.admin)).statusCode, `${k}?${qs}`).toBe(400);
    for (const qs of ['asset=not an asset!!', 'direction=sideways', 'timeframe=W9', 'visibility=secret']) expect((await get(ctx, `${A}/signals?${qs}`, ctx.cookies.admin)).statusCode, qs).toBe(400);
    // exactly one year and exactly today are accepted
    expect((await get(ctx, `${A}/users?from=2025-04-15&to=2026-04-15`, ctx.cookies.admin)).statusCode).toBe(200);
  });

  it('defaults to the last 30 UTC days ending today, states its range, and is never cached', async () => {
    const ctx = await fresh();
    const res = await get(ctx, `${A}/users`, ctx.cookies.admin);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    const r = res.json();
    expect(r.range).toEqual({ from: '2026-03-17', to: '2026-04-15', days: 30, interval: 'day', timezone: 'UTC' });
    expect(r.registrations).toHaveLength(30);
    expect(r.definitions.length).toBeGreaterThan(3);
    const long = await rep(ctx, 'users', 'from=2025-12-01&to=2026-04-15');
    expect(long.range.interval).toBe('month');
    expect(long.registrations.map((p: { bucket: string }) => p.bucket)).toEqual(['2025-12', '2026-01', '2026-02', '2026-03', '2026-04']);
  });
});

describe('analytics: empty and incomplete data', () => {
  it('returns honest zeros and nulls, never invented numbers', async () => {
    const ctx = await fresh();
    await ctx.db.query('delete from subscriptions');
    const r = await rep(ctx, 'revenue', MARCH);
    expect(r.totals).toEqual([]); expect(r.series).toEqual([]); expect(r.byProvider).toEqual([]);
    expect(r.attempts).toEqual({ succeeded: 0, failed: 0, cancelled: 0, pending: 0, started: 0 });
    expect(r.subscriptions).toMatchObject({ new: 0, states: { active: 0, grace: 0, expired: 0, cancelled: 0, withAccess: 0 }, plans: [] });
    const s = await rep(ctx, 'signals', MARCH);
    expect(s.summary).toMatchObject({ eligible: 0, scored: 0, winRate: null, sufficient: false });
    expect(s.series).toHaveLength(31); expect(s.series.every((p: { published: number }) => p.published === 0)).toBe(true);
    expect(s.unavailable[0].metric).toBe('strategy');
    const m = await rep(ctx, 'marketplace', MARCH);
    expect(m).toMatchObject({ acquisitions: { paid: 0, free: 0, refunded: 0 }, downloads: { total: 0, uniqueDownloaders: 0 }, popularity: [], reviews: { counted: 0, average: null, newInRange: 0 } });
    const c = await rep(ctx, 'community', MARCH);
    expect(c.messages).toMatchObject({ total: 0, participants: 0, removedOrHidden: 0 });
    expect(c.moderation).toMatchObject({ reportsFiled: 0, openNow: 0, messagesHidden: 0 });
    expect(c.rooms.busiest).toEqual([]);
    const u = await rep(ctx, 'users', MARCH);
    expect(u.active.windows.map((w: { users: number }) => w.users)).toEqual([0, 0, 0]);
  });
});

describe('analytics: users', () => {
  it('counts registrations on exact UTC day edges and keeps totals independent of the range', async () => {
    const ctx = await fresh();
    const at: Record<string, string> = { free: '2026-03-01T00:00:00.000Z', premium: '2026-02-28T23:59:59.999Z', moderator: '2026-03-31T23:59:59.999Z', admin: '2026-04-01T00:00:00.000Z' };
    for (const [k, v] of Object.entries(at)) await backdate(ctx, 'users', 'created_at', ctx.users[k as 'free'].id, v);
    const r = await rep(ctx, 'users', MARCH);
    expect(r.total).toBe(4); expect(r.newUsers).toBe(2);
    const byDay = Object.fromEntries(r.registrations.map((p: { bucket: string; newUsers: number }) => [p.bucket, p.newUsers]));
    expect(byDay['2026-03-01']).toBe(1); expect(byDay['2026-03-31']).toBe(1); expect(Object.values(byDay).reduce((a, b) => (a as number) + (b as number), 0)).toBe(2);
    expect(r.registrations).toHaveLength(31);
    const monthly = await rep(ctx, 'users', 'from=2026-02-01&to=2026-04-15&interval=month');
    expect(monthly.registrations.map((p: { bucket: string; newUsers: number }) => [p.bucket, p.newUsers])).toEqual([['2026-02', 1], ['2026-03', 2], ['2026-04', 1]]);
    expect(r.roles).toEqual([{ role: 'free', users: 2 }, { role: 'moderator', users: 1 }, { role: 'admin', users: 1 }]);
    expect(r.membership).toEqual({ withAccess: 1, withoutAccess: 3 });
  });

  it('defines activity by recorded actions in 1, 7 and 30 days ending at the range end, counting each person once', async () => {
    const ctx = await fresh();
    const room = (await send(ctx, 'POST', '/api/staff/rooms', ctx.cookies.admin, { name: 'Active room', slug: 'active-room', description: 'd', category: 'general_discussion' })).json().room;
    const [uA, uB, uC, uD] = [await member(ctx, 'a'), await member(ctx, 'b'), await member(ctx, 'c'), await member(ctx, 'd')];
    const say = async (u: { cookie: string }, at: string) => {
      const res = await send(ctx, 'POST', `/api/rooms/${room.slug}/messages`, u.cookie, { body: 'hello' });
      expect(res.statusCode).toBe(201);
      await backdate(ctx, 'room_messages', 'created_at', res.json().message.id, at);
    };
    await say(uA, '2026-04-10T23:00:00.000Z'); await say(uA, '2026-04-05T10:00:00.000Z'); // twice: still one person
    await say(uB, '2026-04-05T10:00:00.000Z');
    await say(uC, '2026-03-20T10:00:00.000Z');
    await say(uD, '2026-03-01T10:00:00.000Z'); // too old for any window
    const r = await rep(ctx, 'users', 'from=2026-04-01&to=2026-04-10');
    expect(r.active.asOf).toBe('2026-04-11T00:00:00.000Z');
    expect(r.active.windows.map((w: { windowDays: number; users: number }) => [w.windowDays, w.users])).toEqual([[1, 1], [7, 2], [30, 3]]);
    expect(r.active.windows[2].shareOfRegistered).toBeCloseTo(3 / r.total, 5);
    expect(r.active.sources).toContain('room_messages');
    const edge = await rep(ctx, 'users', 'from=2026-04-01&to=2026-04-11'); // a message exactly at the window start is included, one just before is not
    expect(edge.active.windows[0].users).toBe(0);
  });
});

describe('analytics: revenue and subscriptions', () => {
  async function scenario() {
    const ctx = await fresh();
    ctx.clock.current = new Date('2026-03-10T09:00:00Z');
    const [m1, m2, m3, m4, m5] = [await member(ctx, 'm1'), await member(ctx, 'm2'), await member(ctx, 'm3'), await member(ctx, 'm4'), await member(ctx, 'm5')];
    const a = await pay(ctx, m1.cookie, 'premium_monthly'); // 150,000 fully refunded
    await align(ctx);
    ctx.clock.current = new Date('2026-03-12T09:00:00Z');
    const b = await pay(ctx, m2.cookie, 'premium_yearly'); // 1,400,000, 100,000 refunded
    await align(ctx);
    ctx.clock.current = new Date('2026-03-15T09:00:00Z');
    await pay(ctx, m3.cookie, 'premium_monthly', 'failed');
    await startPayment(ctx, m4.cookie, 'premium_quarterly'); // pending
    await align(ctx);
    const prod = await forSale(ctx);
    ctx.clock.current = new Date('2026-03-20T09:00:00Z');
    const c = await buyAndPay(ctx, m5.cookie, prod.slug); // 250,000 product
    await align(ctx);
    const refund = (id: string, body: object) => send(ctx, 'POST', `/api/admin/payments/${id}/refund`, ctx.cookies.admin, body);
    expect((await refund(a.id, { reason: 'customer request' })).statusCode).toBe(200);
    expect((await refund(b.id, { amountMinor: 100000, reason: 'goodwill' })).statusCode).toBe(200);
    ctx.clock.current = new Date(NOW);
    return { ctx, a, b, c, m: [m1, m2, m3, m4, m5] };
  }

  it('reports gross, refunds and net from verified payments only, split by method and by plan versus product', async () => {
    const { ctx } = await scenario();
    const r = await rep(ctx, 'revenue', MARCH);
    expect(r.totals).toEqual([{ currency: 'KES', grossMinor: 1800000, refundedMinor: 250000, netMinor: 1550000, payments: 3, refundedPayments: 2 }]);
    expect(r.byProvider).toEqual([{ currency: 'KES', provider: 'mock', grossMinor: 1800000, refundedMinor: 250000, netMinor: 1550000, payments: 3 }]);
    expect(r.bySource).toEqual([
      { currency: 'KES', kind: 'plan', grossMinor: 1550000, refundedMinor: 250000, netMinor: 1300000, payments: 2 },
      { currency: 'KES', kind: 'product', grossMinor: 250000, refundedMinor: 0, netMinor: 250000, payments: 1 },
    ]);
    // pending and failed are visible as attempts and never as revenue
    expect(r.attempts).toEqual({ succeeded: 3, failed: 1, cancelled: 0, pending: 1, started: 5 });
    const day = (d: string) => r.series[0].points.find((p: { bucket: string }) => p.bucket === d);
    expect(day('2026-03-10')).toMatchObject({ grossMinor: 150000, refundedMinor: 150000, netMinor: 0, payments: 1 });
    expect(day('2026-03-12')).toMatchObject({ grossMinor: 1400000, refundedMinor: 100000, netMinor: 1300000 });
    expect(day('2026-03-15')).toMatchObject({ grossMinor: 0, payments: 0 });
    expect(r.series[0].points.reduce((s: number, p: { grossMinor: number }) => s + p.grossMinor, 0)).toBe(1800000);
  });

  it('never counts a failed, cancelled or pending payment as revenue, even if its record carries a payment date', async () => {
    const { ctx } = await scenario();
    const before = (await rep(ctx, 'revenue', MARCH)).totals;
    // Corrupt or legacy data: unsettled payments that nevertheless have a paid_at inside the range. The status rule must still exclude them.
    await ctx.db.query("update payments set paid_at = $1 where status in ('failed', 'pending')", [new Date('2026-03-15T10:00:00Z')]);
    expect(await countRows(ctx, 'payments', "status in ('failed','pending') and paid_at is not null")).toBe(2);
    const after = await rep(ctx, 'revenue', MARCH);
    expect(after.totals).toEqual(before);
    expect(after.series[0].points.reduce((s: number, p: { grossMinor: number }) => s + p.grossMinor, 0)).toBe(1800000);
    expect(after.attempts).toMatchObject({ succeeded: 3, failed: 1, pending: 1 });
  });

  it('agrees with the existing billing dashboard for the same period', async () => {
    const { ctx } = await scenario();
    const mine = (await rep(ctx, 'revenue', MARCH)).totals[0];
    const theirs = (await get(ctx, '/api/admin/billing/summary?from=2026-03-01&to=2026-04-01', ctx.cookies.admin)).json();
    expect(theirs.revenue).toEqual([{ currency: 'KES', grossMinor: mine.grossMinor, refundedMinor: mine.refundedMinor, netMinor: mine.netMinor, payments: mine.payments }]);
    expect(theirs.payments).toMatchObject({ failed: 1, pending: 1 });
    const states = (await rep(ctx, 'revenue', MARCH)).subscriptions.states;
    expect(states).toEqual(theirs.subscribers);
  });

  it('does not double count when the provider repeats a notification', async () => {
    const { ctx, a, c } = await scenario();
    const before = await rep(ctx, 'revenue', MARCH);
    for (const evt of [a.evt, c.evt]) { expect([200, 202, 204]).toContain((await deliver(ctx, evt)).statusCode); await deliver(ctx, evt); }
    const after = await rep(ctx, 'revenue', MARCH);
    expect(after.totals).toEqual(before.totals); expect(after.attempts).toEqual(before.attempts);
    expect(await countRows(ctx, 'payments', "status in ('succeeded','partially_refunded','refunded')")).toBe(3);
  });

  it('puts a payment on the correct side of the UTC day and month edges', async () => {
    const ctx = await fresh();
    const edges = { A: '2026-02-28T23:59:59.999Z', B: '2026-03-01T00:00:00.000Z', C: '2026-03-31T23:59:59.999Z', D: '2026-04-01T00:00:00.000Z' };
    for (const [name, at] of Object.entries(edges)) {
      const m = await member(ctx, name.toLowerCase());
      const p = await pay(ctx, m.cookie, 'premium_monthly');
      await ctx.db.query('update payments set paid_at = $2, created_at = $2 where id = $1', [p.id, new Date(at)]);
    }
    const mar = await rep(ctx, 'revenue', MARCH);
    expect(mar.totals[0]).toMatchObject({ grossMinor: 300000, payments: 2 });
    const pts = mar.series[0].points;
    expect(pts.find((p: { bucket: string }) => p.bucket === '2026-03-01').grossMinor).toBe(150000);
    expect(pts.find((p: { bucket: string }) => p.bucket === '2026-03-31').grossMinor).toBe(150000);
    const apr = await rep(ctx, 'revenue', 'from=2026-04-01&to=2026-04-01');
    expect(apr.totals[0]).toMatchObject({ grossMinor: 150000, payments: 1 });
    const q = await rep(ctx, 'revenue', 'from=2026-02-01&to=2026-04-15&interval=month');
    expect(q.series[0].points.map((p: { bucket: string; grossMinor: number }) => [p.bucket, p.grossMinor])).toEqual([['2026-02', 150000], ['2026-03', 300000], ['2026-04', 150000]]);
    expect((await rep(ctx, 'revenue', 'from=2026-03-31&to=2026-03-31')).totals[0].grossMinor).toBe(150000);
  });

  it('counts new subscriptions once, separates paid from granted, and does not count renewals', async () => {
    const ctx = await fresh();
    const m = await member(ctx, 'renewer');
    const first = await pay(ctx, m.cookie, 'premium_monthly');
    await pay(ctx, m.cookie, 'premium_monthly'); // renewal: same subscription row
    expect(await countRows(ctx, 'subscriptions', 'user_id = $1', [m.id])).toBe(1);
    const sub = (await row<{ id: string }>(ctx, 'select id from subscriptions where user_id = $1', [m.id]))[0]!;
    await backdate(ctx, 'subscriptions', 'created_at', sub.id, '2026-03-05T10:00:00Z');
    const granted = (await row<{ id: string }>(ctx, 'select id from subscriptions where user_id = $1', [ctx.users.premium.id]))[0]!;
    await backdate(ctx, 'subscriptions', 'created_at', granted.id, '2026-03-06T10:00:00Z');
    expect(first.res.statusCode).toBeLessThan(300);
    const r = (await rep(ctx, 'revenue', MARCH)).subscriptions;
    expect(r.new).toBe(2);
    const at = (d: string) => r.series.find((p: { bucket: string }) => p.bucket === d);
    expect(at('2026-03-05')).toMatchObject({ paid: 1, granted: 0 }); expect(at('2026-03-06')).toMatchObject({ paid: 0, granted: 1 });
    expect(r.states.withAccess).toBe(2);
  });

  it('keeps currencies apart and exposes no personal or payment-reference data', async () => {
    const { ctx } = await scenario();
    await ctx.db.query("update payments set currency = 'USD' where status = 'partially_refunded'");
    const r = await rep(ctx, 'revenue', MARCH);
    expect(r.totals.map((t: { currency: string }) => t.currency)).toEqual(['KES', 'USD']);
    expect(r.series.map((s: { currency: string }) => s.currency)).toEqual(['KES', 'USD']);
    for (const kind of KINDS) expect(JSON.stringify(await rep(ctx, kind, MARCH))).not.toMatch(/@example\.com|password|provider_reference|payer|reference/i);
  });
});

describe('analytics: signals use the public track-record methodology', () => {
  const BUY = { direction: 'buy', entry: 100, stopLoss: 90, takeProfit1: 120, takeProfit2: 130, takeProfit3: 150, visibility: 'free', timeframe: 'H1', asset: 'XAUUSD' };
  const SELL = { direction: 'sell', entry: 100, stopLoss: 110, takeProfit1: 80, takeProfit2: 70, takeProfit3: 60 };
  async function seed() {
    const ctx = await fresh();
    const mk = async (over: Record<string, unknown>, at: string, close?: Record<string, unknown>) => {
      const s = await createSignal(ctx, { ...BUY, ...over });
      if (close) expect((await send(ctx, 'POST', `/api/admin/signals/${s.id}/close`, ctx.cookies.admin, close)).statusCode).toBe(200);
      await backdate(ctx, 'signals', 'created_at', s.id, at);
    };
    await mk({}, '2026-03-01T00:00:00Z', { result: 'tp_hit', tpLevel: 1, pips: 200 });
    await mk({}, '2026-03-01T23:59:59Z', { result: 'tp_hit', tpLevel: 1, pips: 200 });
    await mk({ ...SELL, asset: 'EURUSD' }, '2026-03-15T10:00:00Z', { result: 'sl_hit', pips: -100 });
    await mk({ asset: 'EURUSD' }, '2026-03-31T23:59:59Z');
    await mk({}, '2026-02-28T23:59:59Z', { result: 'tp_hit', tpLevel: 1, pips: 200 }); // before the range
    await mk({}, '2026-04-01T00:00:00Z'); // after the range
    return ctx;
  }

  it('matches the public track record exactly for the same period and filters', async () => {
    const ctx = await seed();
    for (const qs of ['', '&asset=EURUSD', '&direction=sell', '&timeframe=H1', '&visibility=free']) {
      const mine = await rep(ctx, 'signals', MARCH + qs);
      const pub = (await get(ctx, `/api/performance?${MARCH}${qs}`)).json();
      expect(mine.summary, qs).toEqual(pub.summary);
      expect(mine.byAsset, qs).toEqual(pub.byAsset);
      expect(mine.methodology).toEqual(pub.methodology);
    }
  });

  it('counts wins, losses and unresolved signals and publishes per day within the range edges', async () => {
    const ctx = await seed();
    const r = await rep(ctx, 'signals', MARCH);
    expect(r.summary).toMatchObject({ eligible: 4, win: 2, loss: 1, open: 1, scored: 3, completed: 3, sufficient: false });
    expect(r.summary.winRate).toBe(66.7); // reported by the methodology; the interface withholds it while `sufficient` is false
    const day = (d: string) => r.series.find((p: { bucket: string }) => p.bucket === d);
    expect(day('2026-03-01')).toMatchObject({ published: 2, wins: 2 });
    expect(day('2026-03-15')).toMatchObject({ published: 1, losses: 1 });
    expect(day('2026-03-31')).toMatchObject({ published: 1, open: 1 });
    expect(r.series.reduce((s: number, p: { published: number }) => s + p.published, 0)).toBe(r.summary.eligible);
    expect(r.byAsset.map((g: { key: string; eligible: number }) => [g.key, g.eligible])).toEqual([['EURUSD', 2], ['XAUUSD', 2]]);
    expect((await rep(ctx, 'signals', `${MARCH}&asset=EURUSD`)).summary.eligible).toBe(2);
    expect(r.unavailable).toEqual([{ metric: 'strategy', reason: expect.stringMatching(/strategy/i) }]);
  });
});

describe('analytics: marketplace', () => {
  it('separates paid from free acquisitions, counts refunds, downloads, popularity and counted ratings', async () => {
    const ctx = await fresh();
    const [m1, m2, m3] = [await member(ctx, 'buyer1'), await member(ctx, 'buyer2'), await member(ctx, 'buyer3')];
    const a = await forSale(ctx, { name: 'Alpha Bot' });
    const b = await forSale(ctx, { name: 'Beta Bot', pricing: 'free', priceMinor: undefined });
    await forSale(ctx, { name: 'Gamma Bot' }); // published, nobody acquired it
    const draft = await send(ctx, 'POST', '/api/admin/marketplace/products', ctx.cookies.admin, { name: 'Draft Bot', slug: 'draft-bot', pricing: 'free', summary: 'A draft product for testing the counts' });
    void draft;
    const p1 = await buyAndPay(ctx, m1.cookie, a.slug);
    const p2 = await buyAndPay(ctx, m2.cookie, a.slug);
    expect((await send(ctx, 'POST', `/api/marketplace/products/${b.slug}/purchase`, m3.cookie, { provider: 'mock' })).statusCode).toBeLessThan(300);
    expect((await download(ctx, m1.cookie, a.slug, a.fileId)).statusCode).toBe(200);
    expect((await download(ctx, m3.cookie, b.slug, b.fileId)).statusCode).toBe(200);
    expect((await send(ctx, 'POST', `/api/marketplace/products/${a.slug}/reviews`, m2.cookie, { rating: 4, title: 'Fine', body: 'Worked as described for a few weeks.' })).statusCode).toBe(201);
    expect((await send(ctx, 'POST', `/api/admin/payments/${p1.paymentId}/refund`, ctx.cookies.admin, { reason: 'customer request' })).statusCode).toBe(200);
    expect(p2.res.statusCode).toBeLessThan(300);

    const r = await rep(ctx, 'marketplace');
    expect(r.products.byStatus).toMatchObject({ published: 3 });
    expect(r.products.byStatus.draft ?? 0).toBeLessThanOrEqual(1);
    expect(r.acquisitions).toMatchObject({ paid: 2, free: 1, refunded: 1 });
    expect(r.downloads).toMatchObject({ total: 2, uniqueDownloaders: 2 });
    expect(r.popularity.map((p: { name: string; paid: number; free: number; acquisitions: number }) => [p.name, p.paid, p.free, p.acquisitions])).toEqual([['Alpha Bot', 2, 0, 2], ['Beta Bot', 0, 1, 1]]);
    expect(r.popularity[0]).toMatchObject({ downloads: 1, rating: { avg: 4, n: 1 } });
    expect(r.popularity[1]).toMatchObject({ downloads: 1, rating: { avg: null, n: 0 } });
    expect(r.reviews).toMatchObject({ counted: 1, average: 4, newInRange: 1 });
    expect(r.reviews.distribution).toEqual([{ rating: 5, reviews: 0 }, { rating: 4, reviews: 1 }, { rating: 3, reviews: 0 }, { rating: 2, reviews: 0 }, { rating: 1, reviews: 0 }]);
    const today = r.acquisitions.series.at(-1);
    expect(today).toMatchObject({ paid: 2, free: 1, refunded: 1 });
    expect(r.downloads.series.at(-1).downloads).toBe(2);
    // out-of-range window sees none of it
    expect((await rep(ctx, 'marketplace', MARCH)).acquisitions).toMatchObject({ paid: 0, free: 0 });
    expect(JSON.stringify(r)).not.toMatch(/@example\.com|entitlement_?key|"entitlementKey"|sha256|storage_?(key|path)|licen[cs]e_?key/i);
  });

  it('does not count unfinished purchases as acquisitions', async () => {
    const ctx = await fresh();
    const m = await member(ctx, 'hesitant');
    const a = await forSale(ctx, { name: 'Pending Bot' });
    const s = await startBuy(ctx, m.cookie, a.slug);
    expect((await rep(ctx, 'marketplace')).acquisitions).toMatchObject({ paid: 0, free: 0 });
    await settle(ctx, s.reference, 'failed');
    await align(ctx);
    expect((await rep(ctx, 'marketplace')).acquisitions).toMatchObject({ paid: 0, free: 0 });
    expect((await rep(ctx, 'revenue')).attempts).toMatchObject({ succeeded: 0, failed: 1 });
  });
});

describe('analytics: community and moderation', () => {
  it('counts messages, posters, removed messages, busiest rooms and reports on exact day edges', async () => {
    const ctx = await fresh();
    const mkRoom = async (n: string) => (await send(ctx, 'POST', '/api/staff/rooms', ctx.cookies.admin, { name: `Room ${n}`, slug: `room-${n}`, description: 'd', category: 'general_discussion' })).json().room as { id: string; slug: string };
    const r1 = await mkRoom('one'); const r2 = await mkRoom('two');
    const [u1, u2] = [await member(ctx, 'talker1'), await member(ctx, 'talker2')];
    const say = async (room: { slug: string }, u: { cookie: string }, at: string) => {
      const res = await send(ctx, 'POST', `/api/rooms/${room.slug}/messages`, u.cookie, { body: 'a message' });
      expect(res.statusCode).toBe(201);
      await backdate(ctx, 'room_messages', 'created_at', res.json().message.id, at);
      return res.json().message.id as string;
    };
    await say(r1, u1, '2026-02-28T23:59:59.999Z'); // before
    const first = await say(r1, u1, '2026-03-01T00:00:00.000Z');
    const second = await say(r1, u2, '2026-03-10T10:00:00.000Z');
    await say(r2, u1, '2026-03-31T23:59:59.999Z');
    await say(r2, u1, '2026-04-01T00:00:00.000Z'); // after
    await ctx.db.query('update room_messages set hidden_at = $2 where id = $1', [second, new Date('2026-03-11T10:00:00Z')]);
    const rpt = await send(ctx, 'POST', `/api/rooms/${r1.slug}/messages/${first}/report`, u2.cookie, { reason: 'spam' });
    expect(rpt.statusCode).toBeLessThan(300);
    const rpt2 = await send(ctx, 'POST', `/api/rooms/${r1.slug}/messages/${first}/report`, (await member(ctx, 'talker3')).cookie, { reason: 'harassment' });
    expect(rpt2.statusCode).toBeLessThan(300);
    const reports = await row<{ id: string }>(ctx, 'select id from message_reports order by created_at');
    for (const x of reports) await backdate(ctx, 'message_reports', 'created_at', x.id, '2026-03-12T10:00:00Z');
    expect((await send(ctx, 'POST', `/api/moderation/reports/${reports[0]!.id}/dismiss`, ctx.cookies.moderator, {})).statusCode).toBe(200);
    await ctx.db.query('update message_reports set resolved_at = $2 where id = $1', [reports[0]!.id, new Date('2026-03-13T10:00:00Z')]);

    const r = await rep(ctx, 'community', MARCH);
    expect(r.messages).toMatchObject({ total: 3, participants: 2, removedOrHidden: 1 });
    const day = (d: string) => r.messages.series.find((p: { bucket: string }) => p.bucket === d);
    expect(day('2026-03-01')).toMatchObject({ messages: 1, participants: 1 }); expect(day('2026-03-10')).toMatchObject({ messages: 1 }); expect(day('2026-03-31')).toMatchObject({ messages: 1 });
    expect(r.rooms).toMatchObject({ active: 2, archived: 0 });
    expect(r.rooms.busiest.map((x: { name: string; messages: number; posters: number }) => [x.name, x.messages, x.posters])).toEqual([['Room one', 2, 2], ['Room two', 1, 1]]);
    expect(r.moderation).toMatchObject({ reportsFiled: 2, filedByStatus: { open: 1, dismissed: 1 }, byReason: { spam: 1, harassment: 1 }, openNow: 1, closedInRange: { dismissed: 1 }, messagesHidden: 1 });
    expect(r.moderation.series.find((p: { bucket: string }) => p.bucket === '2026-03-12').reports).toBe(2);
    expect(JSON.stringify(r)).not.toMatch(/@example\.com|a message|talker/i);
  });

  it('shows at most the ten busiest rooms and states the participation limit', async () => {
    const ctx = await fresh();
    const u = await member(ctx, 'poster');
    for (let i = 0; i < 12; i++) {
      const room = (await send(ctx, 'POST', '/api/staff/rooms', ctx.cookies.admin, { name: `Cap room ${String(i).padStart(2, '0')}`, slug: `cap-room-${i}`, description: 'd', category: 'general_discussion' })).json().room;
      expect((await send(ctx, 'POST', `/api/rooms/${room.slug}/messages`, u.cookie, { body: 'x' })).statusCode).toBe(201);
    }
    const r = await rep(ctx, 'community');
    expect(r.rooms.busiest).toHaveLength(10);
    expect(r.rooms.busiest.map((x: { name: string }) => x.name)).toEqual([...r.rooms.busiest.map((x: { name: string }) => x.name)].sort()); // equal counts: stable, by name
    expect(r.definitions.find((d: { key: string }) => d.key === 'participants').definition).toMatch(/Reading is not recorded/);
  });
});
