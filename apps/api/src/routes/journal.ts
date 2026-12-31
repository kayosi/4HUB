import type { FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../plugins/auth.js';
import { badRequest, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { METHODOLOGY, summarize } from '../journal/metrics.js';
import { providerStatus } from '../journal/provider.js';
import { calendarSchema, createEntrySchema, createGoalSchema, entryListSchema, idSchema, progressSchema, rangeSchema, tradeListSchema, updateEntrySchema, updateGoalSchema } from '../journal/schemas.js';
import {
  accountView, countGoals, countOpenTrades, deleteEntry, deleteGoal, disconnectAccount, entryView, getAccount, getEntry, getGoal, getTrade, goalView, insertEntry, insertGoal, journaledDays,
  listAccounts, listClosedTrades, listGoals, listProgress, pageEntries, pageTrades, recordProgress, tradeView, updateEntry, updateGoal,
} from '../journal/repo.js';

const MAX_GOALS = 200;

/**
 * The personal trading journal. EVERY query is scoped by the signed-in user's id taken from the session, never from the request, and a resource
 * that belongs to someone else is answered with 404, exactly like one that does not exist. Nothing here accepts a profit figure from the client:
 * performance is computed from trade rows that only a (future) provider adapter writes.
 */
const journalRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireAuth);
  app.addHook('onSend', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store'); });
  const uid = (req: { user: { id: string } | null }) => req.user!.id;
  const id = (raw: unknown) => { const r = idSchema.safeParse(raw); if (!r.success) throw notFound('Not found'); return r.data; };

  /** The honest state of automatic import. There is no MT5 connector, so `available` is false and the accounts list is whatever the member has (nothing, today). */
  app.get('/status', async (req) => ({ mt5: providerStatus(), accounts: (await listAccounts(db, uid(req))).map(accountView) }));

  app.get('/accounts', async (req) => ({ accounts: (await listAccounts(db, uid(req))).map(accountView) }));
  app.delete('/accounts/:id', async (req) => {
    const acc = await disconnectAccount(db, uid(req), id((req.params as { id: string }).id));
    if (!acc) throw notFound('Account not found');
    return { account: accountView(acc) };
  });

  const checkAccount = async (userId: string, accountId?: string) => {
    if (accountId && !(await getAccount(db, userId, accountId))) throw notFound('Account not found');
  };

  // ---- overview and trades
  app.get('/overview', async (req) => {
    const userId = uid(req);
    const q = parse(rangeSchema, req.query);
    await checkAccount(userId, q.accountId);
    const range = { from: q.from, to: q.to, accountId: q.accountId };
    const [closed, recent, openTrades, goals, entries, accounts] = await Promise.all([
      listClosedTrades(db, userId, range),
      pageTrades(db, userId, range, 5, 0),
      countOpenTrades(db, userId),
      listGoals(db, userId, 'active', 5),
      pageEntries(db, userId, {}, 3, 0),
      listAccounts(db, userId),
    ]);
    return {
      range: { from: q.from ?? null, to: q.to ?? null, accountId: q.accountId ?? null, by: q.by },
      metrics: summarize(closed.flatMap((t) => (t.closed_at && t.profit_minor !== null ? [{ ...t, closed_at: t.closed_at, profit_minor: t.profit_minor }] : [])), q.by),
      openTrades,
      recentTrades: recent.rows.map(tradeView),
      goals: goals.map(goalView),
      recentEntries: entries.rows.map(entryView),
      status: { mt5: providerStatus(), accounts: accounts.map(accountView) },
      methodology: METHODOLOGY,
    };
  });

  /** One month of daily results (UTC days, by close time) and the days that have a journal entry. */
  app.get('/calendar', async (req) => {
    const userId = uid(req);
    const { month, accountId } = parse(calendarSchema, req.query);
    await checkAccount(userId, accountId);
    const [y, m] = month.split('-').map(Number) as [number, number];
    const from = `${month}-01`;
    const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const closed = await listClosedTrades(db, userId, { from, to, accountId });
    const metrics = summarize(closed.flatMap((t) => (t.closed_at && t.profit_minor !== null ? [{ ...t, closed_at: t.closed_at, profit_minor: t.profit_minor }] : [])), 'day');
    return {
      month,
      currencies: metrics.map((c) => ({ currency: c.currency, totalMinor: c.realizedMinor, trades: c.trades, days: c.activity })),
      journaled: await journaledDays(db, userId, from, to),
    };
  });

  app.get('/trades', async (req) => {
    const userId = uid(req);
    const q = parse(tradeListSchema, req.query);
    await checkAccount(userId, q.accountId);
    const { rows, total } = await pageTrades(db, userId, { from: q.from, to: q.to, accountId: q.accountId }, q.limit, q.offset);
    return { trades: rows.map(tradeView), total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total };
  });

  // ---- entries
  app.get('/entries', async (req) => {
    const q = parse(entryListSchema, req.query);
    const { rows, total } = await pageEntries(db, uid(req), q, q.limit, q.offset);
    return { entries: rows.map(entryView), total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total };
  });
  app.post('/entries', async (req, reply) => {
    const userId = uid(req);
    const b = parse(createEntrySchema, req.body);
    if (b.tradeId && !(await getTrade(db, userId, b.tradeId))) throw notFound('Trade not found'); // someone else's trade is "not found"
    const row = await insertEntry(db, userId, {
      kind: b.kind, tradeId: b.tradeId ?? null, periodStart: b.periodStart ?? null, periodEnd: b.periodEnd ?? null, title: b.title, strategy: b.strategy, reason: b.reason,
      emotionBefore: b.emotionBefore, emotionAfter: b.emotionAfter, wentWell: b.wentWell, wentWrong: b.wentWrong, lessons: b.lessons, improve: b.improve, notes: b.notes, marketConditions: b.marketConditions, followedPlan: b.followedPlan,
    });
    return reply.code(201).send({ entry: entryView(row) });
  });
  app.get('/entries/:id', async (req) => {
    const e = await getEntry(db, uid(req), id((req.params as { id: string }).id));
    if (!e) throw notFound('Entry not found');
    return { entry: entryView(e) };
  });
  app.patch('/entries/:id', async (req) => {
    const userId = uid(req);
    const eid = id((req.params as { id: string }).id);
    const patch = parse(updateEntrySchema, req.body);
    const before = await getEntry(db, userId, eid);
    if (!before) throw notFound('Entry not found');
    const start = 'periodStart' in patch ? patch.periodStart : before.period_start;
    const end = 'periodEnd' in patch ? patch.periodEnd : before.period_end;
    if (start && end && end < start) throw badRequest('Validation failed', { periodEnd: 'The end cannot be before the start' });
    return { entry: entryView((await updateEntry(db, userId, eid, patch))!) };
  });
  app.delete('/entries/:id', async (req, reply) => {
    if (!(await deleteEntry(db, uid(req), id((req.params as { id: string }).id)))) throw notFound('Entry not found');
    return reply.code(204).send();
  });

  // ---- goals
  app.get('/goals', async (req) => {
    const status = (req.query as { status?: string }).status;
    return { goals: (await listGoals(db, uid(req), status && ['active', 'achieved', 'missed', 'paused'].includes(status) ? status : undefined)).map(goalView) };
  });
  app.post('/goals', async (req, reply) => {
    const userId = uid(req);
    const b = parse(createGoalSchema, req.body);
    if ((await countGoals(db, userId)) >= MAX_GOALS) throw badRequest(`You can keep up to ${MAX_GOALS} goals. Delete one you no longer need first.`);
    return reply.code(201).send({ goal: goalView(await insertGoal(db, userId, b)) });
  });
  app.get('/goals/:id', async (req) => {
    const userId = uid(req);
    const gid = id((req.params as { id: string }).id);
    const g = await getGoal(db, userId, gid);
    if (!g) throw notFound('Goal not found');
    return { goal: goalView(g), updates: await listProgress(db, userId, gid) };
  });
  app.patch('/goals/:id', async (req) => {
    const userId = uid(req);
    const gid = id((req.params as { id: string }).id);
    const patch = parse(updateGoalSchema, req.body);
    const before = await getGoal(db, userId, gid);
    if (!before) throw notFound('Goal not found');
    const start = patch.startDate ?? before.start_date;
    const end = 'endDate' in patch ? patch.endDate : before.end_date;
    if (end && end < start) throw badRequest('Validation failed', { endDate: 'The end cannot be before the start' });
    return { goal: goalView((await updateGoal(db, userId, gid, patch))!) };
  });
  app.post('/goals/:id/progress', async (req, reply) => {
    const userId = uid(req);
    const gid = id((req.params as { id: string }).id);
    const b = parse(progressSchema, req.body);
    if (!(await getGoal(db, userId, gid))) throw notFound('Goal not found');
    await recordProgress(db, userId, gid, b.value, b.note);
    return reply.code(201).send({ goal: goalView((await getGoal(db, userId, gid))!), updates: await listProgress(db, userId, gid) });
  });
  app.delete('/goals/:id', async (req, reply) => {
    if (!(await deleteGoal(db, uid(req), id((req.params as { id: string }).id)))) throw notFound('Goal not found');
    return reply.code(204).send();
  });
};

export default journalRoutes;
