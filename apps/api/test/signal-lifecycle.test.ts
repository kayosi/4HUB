import { describe, expect, it } from 'vitest';
import { countRows, createSignal, get, row, send, setup, SECRET, type Ctx } from './helpers.js';

const A = (id: string, what: string) => `/api/admin/signals/${id}/${what}`;
const close = (ctx: Ctx, id: string, body: unknown, cookie: string | undefined = ctx.cookies.admin) => send(ctx, 'POST', A(id, 'close'), cookie, body);
const entry = (ctx: Ctx, id: string, body: unknown = {}, cookie: string | undefined = ctx.cookies.admin) => send(ctx, 'POST', A(id, 'entry-reached'), cookie, body);
const correct = (ctx: Ctx, id: string, body: unknown, cookie: string | undefined = ctx.cookies.admin) => send(ctx, 'POST', A(id, 'correct-outcome'), cookie, body);
type SigRow = { status: string; result: string | null; tp_level: number | null; pips: number | null; closed_at: Date | null; result_at: Date | null; entry_reached_at: Date | null; created_at: Date };
const sig = async (ctx: Ctx, id: string) => (await row<SigRow>(ctx, 'select * from signals where id = $1', [id]))[0]!;
const kinds = async (ctx: Ctx, id: string) => (await row<{ kind: string }>(ctx, 'select kind from signal_updates where signal_id = $1 order by created_at, id', [id])).map((u) => u.kind);
/** Moves a signal's publication time back, to model a signal that has been live for a while. */
const backdate = (ctx: Ctx, id: string, ms: number) => ctx.db.query('update signals set created_at = $2 where id = $1', [id, new Date(Date.now() - ms)]);
const BUY = { entry: 100, stopLoss: 90, takeProfit1: 120, takeProfit2: 130, takeProfit3: 150 };

describe('closing with each outcome', () => {
  it.each([
    ['tp_hit', { result: 'tp_hit', tpLevel: 2, pips: 215 }, { tp_level: 2, pips: 215 }],
    ['sl_hit', { result: 'sl_hit', pips: -80 }, { tp_level: null, pips: -80 }],
    ['breakeven', { result: 'breakeven' }, { tp_level: null, pips: null }],
    ['closed_manual with pips', { result: 'closed_manual', pips: 35 }, { tp_level: null, pips: 35 }],
    ['closed_manual without pips', { result: 'closed_manual' }, { tp_level: null, pips: null }],
    ['cancelled', { result: 'cancelled' }, { tp_level: null, pips: null }],
    ['expired', { result: 'expired' }, { tp_level: null, pips: null }],
  ] as [string, Record<string, unknown>, Record<string, unknown>][])('records %s with its timestamps and an audit entry, leaving the published details untouched', async (_label, body, expected) => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    const before = (await row<Record<string, unknown>>(ctx, 'select entry, stop_loss, take_profit_1, take_profit_2, take_profit_3, created_at, created_by, asset, direction from signals where id = $1', [s.id]))[0]!;
    const res = await close(ctx, s.id, body);
    expect(res.statusCode).toBe(200);
    const after = await sig(ctx, s.id);
    expect(after).toMatchObject({ status: 'closed', result: body.result, ...expected });
    expect(after.closed_at).not.toBeNull();
    expect(res.json().signal).toMatchObject({ status: 'closed', result: body.result, lifecycle: body.result });
    expect(await kinds(ctx, s.id)).toEqual(['created', 'closed']);
    expect((await row<Record<string, unknown>>(ctx, 'select entry, stop_loss, take_profit_1, take_profit_2, take_profit_3, created_at, created_by, asset, direction from signals where id = $1', [s.id]))[0]).toEqual(before);
  });

  it('records when the outcome happened, separately from when it was recorded', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await backdate(ctx, s.id, 86_400_000);
    const at = new Date(Date.now() - 3_600_000);
    await entry(ctx, s.id, { at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    const res = await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1, resultAt: at.toISOString() });
    expect(res.statusCode).toBe(200);
    const r = await sig(ctx, s.id);
    expect(r.result_at!.getTime()).toBe(at.getTime());
    expect(r.closed_at!.getTime()).toBeGreaterThan(at.getTime());
  });

  it.each([
    [{ result: 'banana' }, 'an unknown result'], [{}, 'no result'], [{ result: 'tp_hit' }, 'a take profit hit with no level'], [{ result: 'tp_hit', tpLevel: 3 }, 'a level that does not exist'],
    [{ result: 'sl_hit', tpLevel: 1 }, 'a level on a stop loss hit'], [{ result: 'cancelled', pips: 10 }, 'pips on a cancellation'], [{ result: 'expired', pips: -5 }, 'pips on an expiry'],
    [{ result: 'tp_hit', tpLevel: 1, pips: -20 }, 'negative pips on a take profit hit'], [{ result: 'sl_hit', pips: 20 }, 'positive pips on a stop loss hit'],
    [{ result: 'breakeven', status: 'active' }, 'a client-supplied status'], [{ result: 'breakeven', closedAt: '2020-01-01T00:00:00Z' }, 'a client-supplied closed time'],
    [{ result: 'breakeven', resultAt: 'yesterday' }, 'a badly formatted time'], [{ result: 'breakeven', pips: 'lots' }, 'text pips'],
  ] as [Record<string, unknown>, string][])('rejects %j (%s) and changes nothing', async (body) => {
    const ctx = await setup();
    const s = await createSignal(ctx, { ...BUY, takeProfit3: null });
    const res = await close(ctx, s.id, body);
    expect(res.statusCode).toBe(400);
    expect((await sig(ctx, s.id)).status).toBe('active');
    expect(await kinds(ctx, s.id)).toEqual(['created']);
  });

  it('refuses a stop loss "hit" when the stop is at or beyond entry (that is not a loss)', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await send(ctx, 'PATCH', `/api/admin/signals/${s.id}`, ctx.cookies.admin, { stopLoss: 100 }); // moved to breakeven
    const res = await close(ctx, s.id, { result: 'sl_hit' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/not a loss/);
    expect((await close(ctx, s.id, { result: 'breakeven' })).statusCode).toBe(200);
  });

  it('checks the stop-loss side for sells too', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, { direction: 'sell', entry: 100, stopLoss: 110, takeProfit1: 80, takeProfit2: 70, takeProfit3: 60 });
    expect((await close(ctx, s.id, { result: 'sl_hit', pips: -100 })).statusCode).toBe(200);
    const t = await createSignal(ctx, { direction: 'sell', entry: 100, stopLoss: 110, takeProfit1: 80, takeProfit2: 70, takeProfit3: 60 });
    await send(ctx, 'PATCH', `/api/admin/signals/${t.id}`, ctx.cookies.admin, { stopLoss: 95 });
    expect((await close(ctx, t.id, { result: 'sl_hit' })).statusCode).toBe(400);
  });
});

describe('entry reached', () => {
  it('is recorded once, audited, visible as a lifecycle stage, and repeating it changes nothing', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    expect(s.lifecycle).toBe('published');
    const first = await entry(ctx, s.id);
    expect(first.statusCode).toBe(200);
    expect(first.json().signal).toMatchObject({ lifecycle: 'entry_reached', status: 'active', entryReachedAt: expect.any(String) });
    const stamp = (await sig(ctx, s.id)).entry_reached_at!.getTime();
    for (let i = 0; i < 3; i++) expect((await entry(ctx, s.id)).statusCode).toBe(200);
    expect((await sig(ctx, s.id)).entry_reached_at!.getTime()).toBe(stamp); // the first recording stands
    expect(await kinds(ctx, s.id)).toEqual(['created', 'entry_reached']);
    const [u] = await row<{ message: string; changes: Record<string, { from: unknown }> }>(ctx, "select message, changes from signal_updates where kind = 'entry_reached'");
    expect(u).toMatchObject({ message: 'Entry reached', changes: { entryReachedAt: { from: null } } });
  });

  it('simultaneous recordings produce one audit entry', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    const rs = await Promise.all(Array.from({ length: 5 }, () => entry(ctx, s.id)));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    expect(await countRows(ctx, 'signal_updates', "kind = 'entry_reached'")).toBe(1);
  });

  it('accepts a time between publication and now, and nothing else', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    expect((await entry(ctx, s.id, { at: new Date(Date.now() - 86_400_000 * 2).toISOString() })).statusCode).toBe(400); // well before it was published
    expect((await entry(ctx, s.id, { at: new Date(Date.now() + 86_400_000).toISOString() })).statusCode).toBe(400); // in the future
    expect((await entry(ctx, s.id, { at: 'noon' })).statusCode).toBe(400);
    expect((await entry(ctx, s.id, { entryReachedAt: 'x' })).statusCode).toBe(400);
    expect((await sig(ctx, s.id)).entry_reached_at).toBeNull();
    const at = new Date(Date.now() - 1000);
    expect((await entry(ctx, s.id, { at: at.toISOString() })).statusCode).toBe(200);
    expect((await sig(ctx, s.id)).entry_reached_at!.getTime()).toBe(at.getTime());
  });

  it('cannot be recorded on a closed signal', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await close(ctx, s.id, { result: 'cancelled' });
    expect((await entry(ctx, s.id)).statusCode).toBe(409);
    expect((await sig(ctx, s.id)).entry_reached_at).toBeNull();
  });

  it('a trade that was entered cannot be cancelled or expired, but can still end any other way', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await entry(ctx, s.id);
    for (const result of ['cancelled', 'expired']) {
      const res = await close(ctx, s.id, { result });
      expect(res.statusCode, result).toBe(400);
      expect(res.json().error.message).toMatch(/Entry was already reached/);
    }
    expect((await sig(ctx, s.id)).status).toBe('active');
    expect((await close(ctx, s.id, { result: 'closed_manual', pips: -12 })).statusCode).toBe(200);
  });

  it('the outcome time cannot be before the signal was published or before entry, nor in the future', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await backdate(ctx, s.id, 86_400_000);
    const entryAt = new Date(Date.now() - 3_600_000);
    expect((await entry(ctx, s.id, { at: entryAt.toISOString() })).statusCode).toBe(200);
    for (const bad of [new Date(Date.now() - 86_400_000 * 5), new Date(entryAt.getTime() - 5000), new Date(Date.now() + 3_600_000)])
      expect((await close(ctx, s.id, { result: 'breakeven', resultAt: bad.toISOString() })).statusCode, bad.toISOString()).toBe(400);
    expect((await sig(ctx, s.id)).status).toBe('active');
  });
});

describe('retries and simultaneous requests', () => {
  it('closing again with the same outcome returns the signal and records nothing twice', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, { ...BUY, visibility: 'free' });
    const first = await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1, pips: 50 });
    const notifications = await countRows(ctx, 'notifications');
    const stamp = (await sig(ctx, s.id)).closed_at!.getTime();
    for (let i = 0; i < 3; i++) {
      const again = await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1, pips: 50, note: 'retry' });
      expect(again.statusCode).toBe(200);
      expect(again.json().signal.result).toBe('tp_hit');
    }
    expect(first.statusCode).toBe(200);
    expect(await kinds(ctx, s.id)).toEqual(['created', 'closed']);
    expect(await countRows(ctx, 'notifications')).toBe(notifications); // members are not notified twice
    expect((await sig(ctx, s.id)).closed_at!.getTime()).toBe(stamp);
  });

  it('closing again with a DIFFERENT outcome is refused and points to the correction path', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1 });
    for (const body of [{ result: 'sl_hit' }, { result: 'tp_hit', tpLevel: 2 }, { result: 'tp_hit', tpLevel: 1, pips: 5 }]) {
      const res = await close(ctx, s.id, body);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toMatch(/Correct outcome/);
    }
    expect(await sig(ctx, s.id)).toMatchObject({ result: 'tp_hit', tp_level: 1, pips: null });
  });

  it('simultaneous identical closes produce one outcome and one audit entry', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    const rs = await Promise.all(Array.from({ length: 6 }, () => close(ctx, s.id, { result: 'breakeven' })));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    expect(await countRows(ctx, 'signal_updates', "kind = 'closed' and signal_id = $1", [s.id])).toBe(1);
  });

  it('simultaneous CONFLICTING closes: exactly one wins and the stored outcome is the winner\'s', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    const rs = await Promise.all([close(ctx, s.id, { result: 'sl_hit', pips: -10 }), close(ctx, s.id, { result: 'tp_hit', tpLevel: 1, pips: 20 })]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const winner = rs.find((r) => r.statusCode === 200)!.json().signal.result;
    expect((await sig(ctx, s.id)).result).toBe(winner);
    expect(await countRows(ctx, 'signal_updates', "kind = 'closed' and signal_id = $1", [s.id])).toBe(1);
  });
});

describe('correcting a recorded outcome', () => {
  it('needs a closed signal and a reason', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    expect((await correct(ctx, s.id, { result: 'sl_hit', reason: 'recorded wrongly' })).statusCode).toBe(409); // still active
    await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1 });
    expect((await correct(ctx, s.id, { result: 'sl_hit' })).statusCode).toBe(400);
    expect((await correct(ctx, s.id, { result: 'sl_hit', reason: 'x' })).statusCode).toBe(400);
    expect((await correct(ctx, s.id, { result: 'sl_hit', reason: 'a'.repeat(301) })).statusCode).toBe(400);
    expect((await correct(ctx, s.id, { result: 'sl_hit', reason: 'a good reason', status: 'active' })).statusCode).toBe(400);
    expect((await sig(ctx, s.id)).result).toBe('tp_hit');
  });

  it('changes the outcome, keeps the original close time, and records who, what and why in the history', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1, pips: 40 });
    const closedAt = (await sig(ctx, s.id)).closed_at!.getTime();
    const res = await correct(ctx, s.id, { result: 'sl_hit', pips: -30, reason: 'The stop was hit first; I recorded the wrong one' });
    expect(res.statusCode).toBe(200);
    expect(await sig(ctx, s.id)).toMatchObject({ status: 'closed', result: 'sl_hit', tp_level: null, pips: -30 });
    expect((await sig(ctx, s.id)).closed_at!.getTime()).toBe(closedAt);
    const [u] = await row<{ kind: string; author_id: string; message: string; changes: Record<string, { from: unknown; to: unknown }> }>(ctx, "select * from signal_updates where kind = 'outcome_corrected'");
    expect(u).toMatchObject({ author_id: ctx.users.admin.id, changes: { result: { from: 'tp_hit', to: 'sl_hit' }, tpLevel: { from: 1, to: null }, pips: { from: 40, to: -30 } } });
    expect(u!.message).toBe('Outcome corrected from TP1 hit to Stop loss hit. Reason: The stop was hit first; I recorded the wrong one');
    // members who may see the signal see the correction in its history
    const detail = (await get(ctx, `/api/signals/${s.id}`, ctx.cookies.premium)).json();
    expect(detail.updates.map((x: { kind: string }) => x.kind)).toEqual(['created', 'closed', 'outcome_corrected']);
  });

  it('is safe to repeat: the same correction again, or simultaneously, is recorded once', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await close(ctx, s.id, { result: 'tp_hit', tpLevel: 1 });
    const body = { result: 'breakeven', reason: 'closed at entry, not at target' };
    const rs = await Promise.all(Array.from({ length: 5 }, () => correct(ctx, s.id, body)));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    expect((await correct(ctx, s.id, body)).statusCode).toBe(200);
    expect(await countRows(ctx, 'signal_updates', "kind = 'outcome_corrected'")).toBe(1);
    expect((await sig(ctx, s.id)).result).toBe('breakeven');
  });

  it('is held to the same rules as closing', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await entry(ctx, s.id);
    await close(ctx, s.id, { result: 'closed_manual', pips: 5 });
    expect((await correct(ctx, s.id, { result: 'cancelled', reason: 'it never ran' })).statusCode).toBe(400); // entry was reached
    expect((await correct(ctx, s.id, { result: 'tp_hit', tpLevel: 3, pips: -5, reason: 'wrong sign here' })).statusCode).toBe(400);
    expect((await sig(ctx, s.id)).result).toBe('closed_manual');
    expect(await countRows(ctx, 'signal_updates', "kind = 'outcome_corrected'")).toBe(0);
  });

  it('a closed signal still cannot have its published levels edited', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    await close(ctx, s.id, { result: 'breakeven' });
    expect((await send(ctx, 'PATCH', `/api/admin/signals/${s.id}`, ctx.cookies.admin, { entry: 105 })).statusCode).toBe(409);
  });
});

describe('who may record outcomes', () => {
  it('only administrators: visitors get 401, everyone else 403, and nothing changes', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, BUY);
    const closed = await createSignal(ctx, BUY);
    await close(ctx, closed.id, { result: 'tp_hit', tpLevel: 1 });
    const calls: [string, string, unknown][] = [
      ['close', s.id, { result: 'tp_hit', tpLevel: 1 }], ['entry-reached', s.id, {}], ['correct-outcome', closed.id, { result: 'sl_hit', reason: 'trying it on' }],
    ];
    for (const [what, id, body] of calls) {
      expect((await send(ctx, 'POST', A(id, what), undefined, body)).statusCode, `visitor ${what}`).toBe(401);
      for (const role of ['free', 'premium', 'moderator'] as const) expect((await send(ctx, 'POST', A(id, what), ctx.cookies[role], body)).statusCode, `${role} ${what}`).toBe(403);
    }
    expect(await sig(ctx, s.id)).toMatchObject({ status: 'active', result: null, entry_reached_at: null });
    expect((await sig(ctx, closed.id)).result).toBe('tp_hit');
    expect(await countRows(ctx, 'signal_updates', "kind in ('outcome_corrected', 'entry_reached')")).toBe(0);
  });

  it('unknown or malformed ids are a 404, not an error', async () => {
    const ctx = await setup();
    for (const what of ['close', 'entry-reached', 'correct-outcome'])
      for (const id of ['00000000-0000-4000-8000-000000000000', 'not-a-uuid'])
        expect((await send(ctx, 'POST', A(id, what), ctx.cookies.admin, { result: 'breakeven', reason: 'whatever' })).statusCode, `${what} ${id}`).toBe(404);
  });
});

describe('what members see of the lifecycle', () => {
  it('lifecycle facts are public; premium levels stay locked', async () => {
    const ctx = await setup();
    const s = await createSignal(ctx, { ...BUY, entry: SECRET.entry, stopLoss: SECRET.stopLoss, takeProfit1: SECRET.tp1, takeProfit2: null, takeProfit3: null });
    await entry(ctx, s.id);
    const res = await get(ctx, `/api/signals/${s.id}`, ctx.cookies.free);
    expect(res.json().signal).toMatchObject({ locked: true, lifecycle: 'entry_reached', entryReachedAt: expect.any(String) });
    for (const secret of [SECRET.entry, SECRET.stopLoss, SECRET.tp1, SECRET.analysis]) expect(res.body.includes(String(secret)), String(secret)).toBe(false);
  });
});
