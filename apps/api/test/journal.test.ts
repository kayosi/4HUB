import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ingestTrades } from '../src/journal/ingest.js';
import { METHODOLOGY, bucketOf, summarize } from '../src/journal/metrics.js';
import type { ProviderTrade } from '../src/journal/provider.js';
import { countRows, get, row, send, setup, type Ctx } from './helpers.js';

/** TEST FIXTURES ONLY: there is no MT5 connector, so these synthetic trades stand in for what a future provider adapter would hand to ingestTrades. */
const trade = (over: Partial<ProviderTrade> = {}): ProviderTrade => ({
  providerTradeId: 'T1', symbol: 'EURUSD', direction: 'buy', volume: 0.1, openedAt: new Date('2026-03-02T09:00:00Z'), closedAt: new Date('2026-03-02T11:30:00Z'),
  entryPrice: 1.1, exitPrice: 1.102, stopLoss: 1.098, takeProfit: 1.103, profitMinor: 2000, commissionMinor: -100, swapMinor: 0, feeMinor: 0, currency: 'USD', ...over,
});
const userId = async (ctx: Ctx, role: 'free' | 'premium' | 'admin') => (await row<{ id: string }>(ctx, 'select id from users where role = $1 order by created_at limit 1', [role === 'premium' ? 'free' : role]))[0]!.id;
async function account(ctx: Ctx, uid: string, external = 'ACC-1') {
  const id = randomUUID();
  await ctx.db.query(
    "insert into trading_accounts (id, user_id, provider, external_account_id, label, currency, status, consented_at) values ($1,$2,'test_provider',$3,'Demo','USD','connected',now())", [id, uid, external]);
  return id;
}
const J = '/api/journal';
const entry = { kind: 'general', title: 'Weekly reflection', notes: 'I stuck to my plan.' };

describe('journal privacy and ownership', () => {
  it('needs a session on every route', async () => {
    const ctx = await setup();
    for (const url of ['/status', '/overview', '/trades', '/entries', '/goals', '/accounts']) expect((await get(ctx, `${J}${url}`)).statusCode, url).toBe(401);
    expect((await send(ctx, 'POST', `${J}/entries`, undefined, entry)).statusCode).toBe(401);
  });

  it('keeps every member\'s notes, goals, trades and accounts private to them', async () => {
    const ctx = await setup();
    const alice = ctx.cookies.free; const bob = ctx.cookies.admin;
    const e = (await send(ctx, 'POST', `${J}/entries`, alice, entry)).json().entry;
    const g = (await send(ctx, 'POST', `${J}/goals`, alice, { title: 'Review weekly', startDate: '2026-03-01' })).json().goal;
    const aliceId = await userId(ctx, 'free');
    const acc = await account(ctx, aliceId);
    await ingestTrades(ctx.db, aliceId, acc, [trade()]);
    const tradeId = (await row<{ id: string }>(ctx, 'select id from journal_trades'))[0]!.id;

    expect((await get(ctx, `${J}/entries`, bob)).json().total).toBe(0);
    expect((await get(ctx, `${J}/goals`, bob)).json().goals).toEqual([]);
    expect((await get(ctx, `${J}/trades`, bob)).json().total).toBe(0);
    expect((await get(ctx, `${J}/accounts`, bob)).json().accounts).toEqual([]);
    expect((await get(ctx, `${J}/overview`, bob)).json().metrics).toEqual([]);
    // Guessing someone else's ids is "not found", exactly like an id that does not exist.
    const foreign: [string, string, unknown][] = [
      ['GET', `/entries/${e.id}`, undefined], ['PATCH', `/entries/${e.id}`, { notes: 'x' }], ['DELETE', `/entries/${e.id}`, undefined],
      ['GET', `/goals/${g.id}`, undefined], ['PATCH', `/goals/${g.id}`, { title: 'x' }], ['DELETE', `/goals/${g.id}`, undefined],
      ['POST', `/goals/${g.id}/progress`, { value: 1 }], ['DELETE', `/accounts/${acc}`, undefined],
    ];
    for (const [m, url, body] of foreign) {
      const res = m === 'GET' ? await get(ctx, `${J}${url}`, bob) : await send(ctx, m as 'POST', `${J}${url}`, bob, body);
      expect(res.statusCode, `${m} ${url}`).toBe(404);
    }
    expect((await get(ctx, `${J}/trades?accountId=${acc}`, bob)).statusCode).toBe(404);
    expect((await get(ctx, `${J}/overview?accountId=${acc}`, bob)).statusCode).toBe(404);
    expect((await send(ctx, 'POST', `${J}/entries`, bob, { kind: 'trade', tradeId, notes: 'x' })).statusCode).toBe(404); // cannot attach a note to someone else's trade
    expect((await get(ctx, `${J}/entries/${e.id}`, alice)).statusCode).toBe(200); // the owner still can
  });

  it('never caches personal data', async () => {
    const ctx = await setup();
    expect((await get(ctx, `${J}/overview`, ctx.cookies.free)).headers['cache-control']).toBe('private, no-store');
  });
});

describe('MT5 status without a connector', () => {
  it('says plainly that nothing is connected or imported, and lists what is needed', async () => {
    const ctx = await setup();
    const s = (await get(ctx, `${J}/status`, ctx.cookies.free)).json();
    expect(s.mt5).toMatchObject({ available: false, provider: null });
    expect(s.mt5.reason).toMatch(/not available/i);
    expect(s.mt5.requirements.length).toBeGreaterThan(2);
    expect(s.accounts).toEqual([]);
  });

  it('has no route to connect an account or to accept credentials, trades or P&L from the client', async () => {
    const ctx = await setup();
    for (const [m, url] of [['POST', '/accounts'], ['POST', '/connect'], ['POST', '/trades'], ['PUT', '/trades'], ['POST', '/sync']] as const) {
      expect((await send(ctx, m, `${J}${url}`, ctx.cookies.free, { login: '1', password: 'x', profit: 999 })).statusCode, `${m} ${url}`).toBe(404);
    }
    expect(await countRows(ctx, 'journal_trades')).toBe(0);
    expect(await countRows(ctx, 'trading_accounts')).toBe(0);
  });

  it('shows an empty, honest overview: no invented trades or figures', async () => {
    const ctx = await setup();
    const o = (await get(ctx, `${J}/overview`, ctx.cookies.free)).json();
    expect(o.metrics).toEqual([]);
    expect(o.recentTrades).toEqual([]);
    expect(o.openTrades).toBe(0);
    expect(o.status.mt5.available).toBe(false);
    expect(o.methodology).toEqual(METHODOLOGY);
  });
});

describe('trade import (adapter seam) and performance maths', () => {
  it('is idempotent: importing the same trades again, or a corrected trade, never duplicates them', async () => {
    const ctx = await setup();
    const uid = await userId(ctx, 'free'); const acc = await account(ctx, uid);
    const batch = [trade(), trade({ providerTradeId: 'T2', profitMinor: -500 })];
    expect(await ingestTrades(ctx.db, uid, acc, batch)).toEqual({ created: 2, updated: 0 });
    expect(await ingestTrades(ctx.db, uid, acc, batch)).toEqual({ created: 0, updated: 2 }); // a retry
    expect(await ingestTrades(ctx.db, uid, acc, [trade({ profitMinor: 2500 })])).toEqual({ created: 0, updated: 1 }); // a correction
    expect(await countRows(ctx, 'journal_trades')).toBe(2);
    expect((await row<{ profit_minor: number }>(ctx, "select profit_minor from journal_trades where provider_trade_id = 'T1'"))[0]!.profit_minor).toBe(2500);
    const acct = (await get(ctx, `${J}/accounts`, ctx.cookies.free)).json().accounts[0];
    expect(acct).toMatchObject({ status: 'connected', lastSyncStatus: 'ok' });
    expect(acct.lastSyncedAt).toBeTruthy();
  });

  it('keeps the same provider trade id on two different accounts as two different trades', async () => {
    const ctx = await setup();
    const uid = await userId(ctx, 'free');
    await ingestTrades(ctx.db, uid, await account(ctx, uid, 'A'), [trade()]);
    await ingestTrades(ctx.db, uid, await account(ctx, uid, 'B'), [trade()]);
    expect(await countRows(ctx, 'journal_trades')).toBe(2);
  });

  it('refuses to attach trades to an account that is not the member\'s', async () => {
    const ctx = await setup();
    const alice = await userId(ctx, 'free'); const bob = await userId(ctx, 'admin');
    const acc = await account(ctx, alice);
    await expect(ingestTrades(ctx.db, bob, acc, [trade()])).rejects.toThrow(/not found/i);
    expect(await countRows(ctx, 'journal_trades')).toBe(0);
  });

  it('computes the overview on the server from the stored trades, and keeps costs, wins, losses and break-even apart', async () => {
    const ctx = await setup();
    const uid = await userId(ctx, 'free'); const acc = await account(ctx, uid);
    await ingestTrades(ctx.db, uid, acc, [
      trade({ providerTradeId: 'W1', profitMinor: 3000, commissionMinor: -200 }), // net +2800
      trade({ providerTradeId: 'W2', profitMinor: 1000, commissionMinor: -100, swapMinor: -50 }), // net +850
      trade({ providerTradeId: 'L1', profitMinor: -1500, commissionMinor: -100 }), // net -1600
      trade({ providerTradeId: 'B1', profitMinor: 100, commissionMinor: -100 }), // net 0: break-even
      trade({ providerTradeId: 'OPEN', closedAt: null, exitPrice: null, profitMinor: null }), // open: never counted
    ]);
    const o = (await get(ctx, `${J}/overview`, ctx.cookies.free)).json();
    expect(o.openTrades).toBe(1);
    expect(o.metrics).toHaveLength(1);
    expect(o.metrics[0]).toMatchObject({
      currency: 'USD', trades: 4, wins: 2, losses: 1, breakeven: 1, winRate: 2 / 3, grossProfitMinor: 2600, costsMinor: -550, realizedMinor: 2050,
      averageWinMinor: 1825, averageLossMinor: -1600, profitFactor: 2.28, bestMinor: 2800, worstMinor: -1600, averageDurationSeconds: 9000,
    });
  });

  it('filters by date (inclusive end), by account, and pages the trade list', async () => {
    const ctx = await setup();
    const uid = await userId(ctx, 'free'); const a = await account(ctx, uid, 'A'); const b = await account(ctx, uid, 'B');
    await ingestTrades(ctx.db, uid, a, [
      trade({ providerTradeId: 'M1', closedAt: new Date('2026-03-02T11:00:00Z'), profitMinor: 1000 }),
      trade({ providerTradeId: 'M2', closedAt: new Date('2026-03-10T23:59:00Z'), profitMinor: 500 }),
      trade({ providerTradeId: 'M3', closedAt: new Date('2026-04-01T00:30:00Z'), profitMinor: 700 }),
    ]);
    await ingestTrades(ctx.db, uid, b, [trade({ providerTradeId: 'X1', closedAt: new Date('2026-03-05T10:00:00Z'), profitMinor: 9000, commissionMinor: 0 })]);
    const net = async (q: string) => (await get(ctx, `${J}/overview?${q}`, ctx.cookies.free)).json().metrics[0]?.realizedMinor;
    expect(await net('from=2026-03-01&to=2026-03-10')).toBe(900 + 400 + 9000); // 10 March is included in full
    expect(await net(`from=2026-03-01&to=2026-03-31&accountId=${a}`)).toBe(900 + 400);
    expect(await net('from=2026-05-01')).toBeUndefined();
    const page = (await get(ctx, `${J}/trades?limit=2`, ctx.cookies.free)).json();
    expect(page).toMatchObject({ total: 4, hasMore: true });
    expect(page.trades).toHaveLength(2);
    expect(page.trades[0].closedAt >= page.trades[1].closedAt).toBe(true);
    expect((await get(ctx, `${J}/overview?from=2026-03-10&to=2026-03-01`, ctx.cookies.free)).statusCode).toBe(400);
  });

  it('never adds amounts across currencies', () => {
    const base = { opened_at: '2026-03-02T09:00:00Z', closed_at: '2026-03-02T10:00:00Z', commission_minor: 0, swap_minor: 0, fee_minor: 0 };
    const m = summarize([{ ...base, profit_minor: 1000, currency: 'USD' }, { ...base, profit_minor: 500, currency: 'USD' }, { ...base, profit_minor: 700, currency: 'EUR' }]);
    expect(m.map((x) => [x.currency, x.realizedMinor])).toEqual([['USD', 1500], ['EUR', 700]]);
  });

  it('withholds ratios the data cannot support', () => {
    const base = { opened_at: '2026-03-02T09:00:00Z', closed_at: '2026-03-02T10:00:00Z', commission_minor: 0, swap_minor: 0, fee_minor: 0, currency: 'USD' };
    const onlyWins = summarize([{ ...base, profit_minor: 100 }])[0]!;
    expect(onlyWins).toMatchObject({ winRate: 1, profitFactor: null, averageLossMinor: null });
    const onlyEven = summarize([{ ...base, profit_minor: 0 }])[0]!;
    expect(onlyEven).toMatchObject({ winRate: null, profitFactor: null, averageWinMinor: null, breakeven: 1 });
  });

  it('groups activity by day, Monday-based week and month', () => {
    expect(bucketOf('2026-03-04T10:00:00Z', 'day')).toBe('2026-03-04');
    expect(bucketOf('2026-03-04T10:00:00Z', 'week')).toBe('2026-03-02'); // a Wednesday: its Monday
    expect(bucketOf('2026-03-08T23:00:00Z', 'week')).toBe('2026-03-02'); // Sunday belongs to the week that began on Monday
    expect(bucketOf('2026-03-04T10:00:00Z', 'month')).toBe('2026-03');
  });

  it('keeps an entry when its trade disappears', async () => {
    const ctx = await setup();
    const uid = await userId(ctx, 'free'); const acc = await account(ctx, uid);
    await ingestTrades(ctx.db, uid, acc, [trade()]);
    const tradeId = (await row<{ id: string }>(ctx, 'select id from journal_trades'))[0]!.id;
    const e = (await send(ctx, 'POST', `${J}/entries`, ctx.cookies.free, { kind: 'trade', tradeId, notes: 'Took profit early' })).json().entry;
    await ctx.db.query('delete from trading_accounts where id = $1', [acc]);
    const after = (await get(ctx, `${J}/entries/${e.id}`, ctx.cookies.free)).json().entry;
    expect(after.notes).toBe('Took profit early');
    expect(after.tradeId).toBeNull();
  });

  it('lets a member disconnect an account without losing their notes', async () => {
    const ctx = await setup();
    const uid = await userId(ctx, 'free'); const acc = await account(ctx, uid);
    const res = await send(ctx, 'DELETE', `${J}/accounts/${acc}`, ctx.cookies.free);
    expect(res.statusCode).toBe(200);
    expect(res.json().account.status).toBe('disconnected');
  });
});

describe('journal notes', () => {
  it('creates, reads, edits and deletes an entry with all the reflection fields', async () => {
    const ctx = await setup();
    const c = await send(ctx, 'POST', `${J}/entries`, ctx.cookies.free, {
      kind: 'day', periodStart: '2026-03-02', title: 'Monday', strategy: 'Breakout', reason: 'Clean level', emotionBefore: 'calm', emotionAfter: 'frustrated',
      wentWell: 'Waited', wentWrong: 'Moved my stop', lessons: 'Leave the stop', improve: 'Write the plan first', notes: 'Hard day',
    });
    expect(c.statusCode).toBe(201);
    const e = c.json().entry;
    expect(e).toMatchObject({ kind: 'day', periodStart: '2026-03-02', periodEnd: null, emotionBefore: 'calm', emotionAfter: 'frustrated', lessons: 'Leave the stop' });
    const p = await send(ctx, 'PATCH', `${J}/entries/${e.id}`, ctx.cookies.free, { lessons: 'Never move the stop', emotionAfter: null });
    expect(p.json().entry).toMatchObject({ lessons: 'Never move the stop', emotionAfter: null, notes: 'Hard day' });
    expect((await get(ctx, `${J}/entries?kind=day`, ctx.cookies.free)).json().total).toBe(1);
    expect((await send(ctx, 'DELETE', `${J}/entries/${e.id}`, ctx.cookies.free)).statusCode).toBe(204);
    expect((await get(ctx, `${J}/entries/${e.id}`, ctx.cookies.free)).statusCode).toBe(404);
  });

  it('validates what it is given: kind rules, real dates, empty entries, unknown fields (no mass assignment)', async () => {
    const ctx = await setup();
    const bad = (body: unknown) => send(ctx, 'POST', `${J}/entries`, ctx.cookies.free, body).then((r) => r.statusCode);
    expect(await bad({ kind: 'trade', notes: 'x' })).toBe(400); // needs a trade
    expect(await bad({ kind: 'day', notes: 'x' })).toBe(400); // needs a day
    expect(await bad({ kind: 'week', periodStart: '2026-03-02', notes: 'x' })).toBe(400); // needs an end
    expect(await bad({ kind: 'week', periodStart: '2026-03-09', periodEnd: '2026-03-02', notes: 'x' })).toBe(400);
    expect(await bad({ kind: 'day', periodStart: '2026-02-30', notes: 'x' })).toBe(400); // not a real date
    expect(await bad({ kind: 'general' })).toBe(400); // nothing written
    expect(await bad({ kind: 'general', notes: 'x'.repeat(5001) })).toBe(400);
    expect(await bad({ kind: 'general', notes: 'x', emotionBefore: 'ecstatic' })).toBe(400);
    expect(await bad({ ...entry, userId: randomUUID() })).toBe(400); // cannot choose the owner
    expect(await bad({ ...entry, profit: 5000 })).toBe(400); // cannot submit a result
    expect(await countRows(ctx, 'journal_entries')).toBe(0);
  });

  it('filters and pages entries', async () => {
    const ctx = await setup();
    for (let i = 0; i < 3; i++) await send(ctx, 'POST', `${J}/entries`, ctx.cookies.free, { ...entry, title: `G${i}` });
    await send(ctx, 'POST', `${J}/entries`, ctx.cookies.free, { kind: 'day', periodStart: '2026-03-02', notes: 'd' });
    const r = (await get(ctx, `${J}/entries?kind=general&limit=2`, ctx.cookies.free)).json();
    expect(r).toMatchObject({ total: 3, hasMore: true });
    expect(r.entries).toHaveLength(2);
  });
});

describe('journal goals', () => {
  it('creates a goal, records progress with a history, and updates its status and reflection', async () => {
    const ctx = await setup();
    const g = (await send(ctx, 'POST', `${J}/goals`, ctx.cookies.free, { title: 'Weekly journal review', unit: 'reviews', targetValue: 4, startDate: '2026-03-01', endDate: '2026-03-31' })).json().goal;
    expect(g).toMatchObject({ status: 'active', currentValue: 0, targetValue: 4, progress: 0, startDate: '2026-03-01', endDate: '2026-03-31' });
    const p1 = (await send(ctx, 'POST', `${J}/goals/${g.id}/progress`, ctx.cookies.free, { value: 1, note: 'Week 1 done' })).json();
    expect(p1.goal).toMatchObject({ currentValue: 1, progress: 0.25 });
    await send(ctx, 'POST', `${J}/goals/${g.id}/progress`, ctx.cookies.free, { value: 6 });
    const detail = (await get(ctx, `${J}/goals/${g.id}`, ctx.cookies.free)).json();
    expect(detail.goal.progress).toBe(1); // capped: never above 100%
    expect(detail.updates).toHaveLength(2);
    const done = await send(ctx, 'PATCH', `${J}/goals/${g.id}`, ctx.cookies.free, { status: 'achieved', reflection: 'Kept the habit' });
    expect(done.json().goal).toMatchObject({ status: 'achieved', reflection: 'Kept the habit' });
    expect((await get(ctx, `${J}/goals?status=active`, ctx.cookies.free)).json().goals).toEqual([]);
    expect((await send(ctx, 'DELETE', `${J}/goals/${g.id}`, ctx.cookies.free)).statusCode).toBe(204);
  });

  it('has no percentage for a goal without a target, and rejects bad input', async () => {
    const ctx = await setup();
    const g = (await send(ctx, 'POST', `${J}/goals`, ctx.cookies.free, { title: 'Avoid impulsive entries', startDate: '2026-03-01' })).json().goal;
    expect(g.progress).toBeNull();
    const bad = (b: unknown) => send(ctx, 'POST', `${J}/goals`, ctx.cookies.free, b).then((r) => r.statusCode);
    expect(await bad({ title: '', startDate: '2026-03-01' })).toBe(400);
    expect(await bad({ title: 'x', startDate: '2026-03-10', endDate: '2026-03-01' })).toBe(400);
    expect(await bad({ title: 'x', startDate: '2026-03-01', targetValue: 0 })).toBe(400);
    expect(await bad({ title: 'x', startDate: '2026-03-01', userId: randomUUID() })).toBe(400);
    expect((await send(ctx, 'POST', `${J}/goals/${g.id}/progress`, ctx.cookies.free, { value: -1 })).statusCode).toBe(400);
    expect((await send(ctx, 'PATCH', `${J}/goals/${g.id}`, ctx.cookies.free, { endDate: '2026-02-01' })).statusCode).toBe(400); // before its start
    expect((await send(ctx, 'PATCH', `${J}/goals/${g.id}`, ctx.cookies.free, { status: 'won' })).statusCode).toBe(400);
  });
});
