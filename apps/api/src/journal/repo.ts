import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';
import { netOf } from './metrics.js';

type Q = Pick<Db, 'query'>;

// ---------------------------------------------------------------- accounts
export interface AccountRow {
  id: string; user_id: string; provider: string; external_account_id: string; label: string; currency: string | null; timezone: string | null;
  status: 'connected' | 'error' | 'disconnected'; consented_at: Date; last_synced_at: Date | null; last_sync_status: 'ok' | 'error' | null; last_sync_error: string | null;
}
export const accountView = (a: AccountRow) => ({
  id: a.id, provider: a.provider, label: a.label, currency: a.currency, timezone: a.timezone, status: a.status, consentedAt: a.consented_at,
  lastSyncedAt: a.last_synced_at, lastSyncStatus: a.last_sync_status, lastSyncError: a.last_sync_error,
});
export async function listAccounts(db: Q, userId: string): Promise<AccountRow[]> {
  return (await db.query<AccountRow>('select * from trading_accounts where user_id = $1 order by created_at', [userId])).rows;
}
export async function getAccount(db: Q, userId: string, id: string): Promise<AccountRow | undefined> {
  return (await db.query<AccountRow>('select * from trading_accounts where id = $1 and user_id = $2', [id, userId])).rows[0];
}
export async function disconnectAccount(db: Q, userId: string, id: string): Promise<AccountRow | undefined> {
  return (await db.query<AccountRow>(
    "update trading_accounts set status = 'disconnected', updated_at = now() where id = $1 and user_id = $2 returning *", [id, userId])).rows[0];
}

// ---------------------------------------------------------------- trades
export interface TradeRow {
  id: string; user_id: string; account_id: string; provider_trade_id: string; symbol: string; direction: 'buy' | 'sell'; volume: number;
  opened_at: Date; closed_at: Date | null; entry_price: number; exit_price: number | null; stop_loss: number | null; take_profit: number | null;
  profit_minor: number | null; commission_minor: number; swap_minor: number; fee_minor: number; currency: string;
}
export const tradeView = (t: TradeRow) => ({
  id: t.id, accountId: t.account_id, symbol: t.symbol, direction: t.direction, volume: t.volume, openedAt: t.opened_at, closedAt: t.closed_at,
  entryPrice: t.entry_price, exitPrice: t.exit_price, stopLoss: t.stop_loss, takeProfit: t.take_profit,
  profitMinor: t.profit_minor, commissionMinor: t.commission_minor, swapMinor: t.swap_minor, feeMinor: t.fee_minor, currency: t.currency,
  netMinor: t.closed_at && t.profit_minor !== null ? netOf({ ...t, profit_minor: t.profit_minor }) : null,
  durationSeconds: t.closed_at ? Math.max(0, Math.round((new Date(t.closed_at).getTime() - new Date(t.opened_at).getTime()) / 1000)) : null,
});

export interface Range { from?: string | undefined; to?: string | undefined; accountId?: string | undefined }
/** Closed trades in a UTC date range (to is inclusive), always for ONE user. */
function tradeWhere(userId: string, r: Range, closedOnly: boolean) {
  const params: unknown[] = [userId];
  const where = ['user_id = $1'];
  if (closedOnly) where.push('closed_at is not null');
  if (r.from) { params.push(`${r.from}T00:00:00.000Z`); where.push(`coalesce(closed_at, opened_at) >= $${params.length}`); }
  if (r.to) { params.push(new Date(new Date(`${r.to}T00:00:00.000Z`).getTime() + 86_400_000).toISOString()); where.push(`coalesce(closed_at, opened_at) < $${params.length}`); }
  if (r.accountId) { params.push(r.accountId); where.push(`account_id = $${params.length}`); }
  return { sql: where.join(' and '), params };
}
export async function listClosedTrades(db: Q, userId: string, r: Range): Promise<TradeRow[]> {
  const w = tradeWhere(userId, r, true);
  return (await db.query<TradeRow>(`select * from journal_trades where ${w.sql} order by closed_at asc`, w.params)).rows;
}
export async function pageTrades(db: Q, userId: string, r: Range, limit: number, offset: number): Promise<{ rows: TradeRow[]; total: number }> {
  const w = tradeWhere(userId, r, false);
  const total = Number((await db.query<{ c: string }>(`select count(*) as c from journal_trades where ${w.sql}`, w.params)).rows[0]!.c);
  const rows = (await db.query<TradeRow>(
    `select * from journal_trades where ${w.sql} order by coalesce(closed_at, opened_at) desc, id limit ${limit} offset ${offset}`, w.params)).rows;
  return { rows, total };
}
export async function getTrade(db: Q, userId: string, id: string): Promise<TradeRow | undefined> {
  return (await db.query<TradeRow>('select * from journal_trades where id = $1 and user_id = $2', [id, userId])).rows[0];
}
export async function countOpenTrades(db: Q, userId: string): Promise<number> {
  return Number((await db.query<{ c: string }>('select count(*) as c from journal_trades where user_id = $1 and closed_at is null', [userId])).rows[0]!.c);
}

// ---------------------------------------------------------------- entries
export interface EntryRow {
  id: string; user_id: string; trade_id: string | null; kind: 'trade' | 'day' | 'week' | 'general'; period_start: string | null; period_end: string | null;
  title: string; strategy: string; reason: string; emotion_before: string | null; emotion_after: string | null;
  went_well: string; went_wrong: string; lessons: string; improve: string; notes: string; market_conditions: string; followed_plan: boolean | null; created_at: Date; updated_at: Date;
}
const ENTRY_COLS = `id, user_id, trade_id, kind, period_start, period_end, title, strategy, reason,
  emotion_before, emotion_after, went_well, went_wrong, lessons, improve, notes, market_conditions, followed_plan, created_at, updated_at`;
export const entryView = (e: EntryRow) => ({
  id: e.id, kind: e.kind, tradeId: e.trade_id, periodStart: e.period_start, periodEnd: e.period_end, title: e.title, strategy: e.strategy, reason: e.reason,
  emotionBefore: e.emotion_before, emotionAfter: e.emotion_after, wentWell: e.went_well, wentWrong: e.went_wrong, lessons: e.lessons, improve: e.improve,
  notes: e.notes, marketConditions: e.market_conditions, followedPlan: e.followed_plan, createdAt: e.created_at, updatedAt: e.updated_at,
});
export interface NewEntry {
  kind: EntryRow['kind']; tradeId: string | null; periodStart: string | null; periodEnd: string | null; title: string; strategy: string; reason: string;
  emotionBefore: string | null; emotionAfter: string | null; wentWell: string; wentWrong: string; lessons: string; improve: string; notes: string; marketConditions: string; followedPlan: boolean | null;
}
export async function insertEntry(db: Q, userId: string, e: NewEntry): Promise<EntryRow> {
  const id = randomUUID();
  await db.query(
    `insert into journal_entries (id, user_id, trade_id, kind, period_start, period_end, title, strategy, reason, emotion_before, emotion_after, went_well, went_wrong, lessons, improve, notes, market_conditions, followed_plan)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [id, userId, e.tradeId, e.kind, e.periodStart, e.periodEnd, e.title, e.strategy, e.reason, e.emotionBefore, e.emotionAfter, e.wentWell, e.wentWrong, e.lessons, e.improve, e.notes, e.marketConditions, e.followedPlan]);
  return (await getEntry(db, userId, id))!;
}
export async function getEntry(db: Q, userId: string, id: string): Promise<EntryRow | undefined> {
  return (await db.query<EntryRow>(`select ${ENTRY_COLS} from journal_entries where id = $1 and user_id = $2`, [id, userId])).rows[0];
}
const ENTRY_COLUMN: Record<string, string> = {
  periodStart: 'period_start', periodEnd: 'period_end', title: 'title', strategy: 'strategy', reason: 'reason', emotionBefore: 'emotion_before',
  emotionAfter: 'emotion_after', wentWell: 'went_well', wentWrong: 'went_wrong', lessons: 'lessons', improve: 'improve', notes: 'notes', marketConditions: 'market_conditions', followedPlan: 'followed_plan',
};
export async function updateEntry(db: Q, userId: string, id: string, patch: Record<string, unknown>): Promise<EntryRow | undefined> {
  const sets: string[] = []; const params: unknown[] = [id, userId];
  for (const [k, v] of Object.entries(patch)) { const col = ENTRY_COLUMN[k]; if (col) { params.push(v); sets.push(`${col} = $${params.length}`); } }
  if (sets.length) await db.query(`update journal_entries set ${sets.join(', ')}, updated_at = now() where id = $1 and user_id = $2`, params);
  return getEntry(db, userId, id);
}
export async function deleteEntry(db: Q, userId: string, id: string): Promise<boolean> {
  return ((await db.query('delete from journal_entries where id = $1 and user_id = $2', [id, userId])).rowCount ?? 0) > 0;
}
export async function pageEntries(db: Q, userId: string, f: { kind?: string | undefined; tradeId?: string | undefined; from?: string | undefined; to?: string | undefined }, limit: number, offset: number) {
  const params: unknown[] = [userId]; const where = ['user_id = $1'];
  if (f.kind) { params.push(f.kind); where.push(`kind = $${params.length}`); }
  if (f.tradeId) { params.push(f.tradeId); where.push(`trade_id = $${params.length}`); }
  if (f.from) { params.push(`${f.from}T00:00:00.000Z`); where.push(`created_at >= $${params.length}`); }
  if (f.to) { params.push(new Date(new Date(`${f.to}T00:00:00.000Z`).getTime() + 86_400_000).toISOString()); where.push(`created_at < $${params.length}`); }
  const total = Number((await db.query<{ c: string }>(`select count(*) as c from journal_entries where ${where.join(' and ')}`, params)).rows[0]!.c);
  const rows = (await db.query<EntryRow>(
    `select ${ENTRY_COLS} from journal_entries where ${where.join(' and ')} order by created_at desc, id limit ${limit} offset ${offset}`, params)).rows;
  return { rows, total };
}

/** Days in the range (inclusive) that have a "trading day" entry. */
export async function journaledDays(db: Q, userId: string, from: string, to: string): Promise<string[]> {
  const { rows } = await db.query<{ period_start: string }>(
    "select period_start from journal_entries where user_id = $1 and kind = 'day' and period_start >= $2 and period_start <= $3", [userId, from, to]);
  return [...new Set(rows.map((r) => r.period_start))].sort();
}

// ---------------------------------------------------------------- goals
export interface GoalRow {
  id: string; user_id: string; title: string; description: string; unit: string; target_value: number | null; current_value: number;
  start_date: string; end_date: string | null; status: 'active' | 'achieved' | 'missed' | 'paused'; reflection: string; created_at: Date; updated_at: Date;
}
const GOAL_COLS = `id, user_id, title, description, unit, target_value, current_value, start_date, end_date, status, reflection, created_at, updated_at`;
export const goalView = (g: GoalRow) => ({
  id: g.id, title: g.title, description: g.description, unit: g.unit, targetValue: g.target_value, currentValue: g.current_value,
  /** 0..1 when there is a target, else null: a goal without a target has no percentage. */
  progress: g.target_value ? Math.min(1, g.current_value / g.target_value) : null,
  startDate: g.start_date, endDate: g.end_date, status: g.status, reflection: g.reflection, createdAt: g.created_at, updatedAt: g.updated_at,
});
export async function countGoals(db: Q, userId: string): Promise<number> {
  return Number((await db.query<{ c: string }>('select count(*) as c from journal_goals where user_id = $1', [userId])).rows[0]!.c);
}
export async function insertGoal(db: Q, userId: string, g: { title: string; description: string; unit: string; targetValue: number | null; startDate: string; endDate: string | null }): Promise<GoalRow> {
  const id = randomUUID();
  await db.query(
    'insert into journal_goals (id, user_id, title, description, unit, target_value, start_date, end_date) values ($1,$2,$3,$4,$5,$6,$7,$8)',
    [id, userId, g.title, g.description, g.unit, g.targetValue, g.startDate, g.endDate]);
  return (await getGoal(db, userId, id))!;
}
export async function getGoal(db: Q, userId: string, id: string): Promise<GoalRow | undefined> {
  return (await db.query<GoalRow>(`select ${GOAL_COLS} from journal_goals where id = $1 and user_id = $2`, [id, userId])).rows[0];
}
export async function listGoals(db: Q, userId: string, status?: string, limit = 100): Promise<GoalRow[]> {
  const params: unknown[] = [userId]; let where = 'user_id = $1';
  if (status) { params.push(status); where += ` and status = $${params.length}`; }
  return (await db.query<GoalRow>(`select ${GOAL_COLS} from journal_goals where ${where} order by created_at desc limit ${limit}`, params)).rows;
}
const GOAL_COLUMN: Record<string, string> = {
  title: 'title', description: 'description', unit: 'unit', targetValue: 'target_value', startDate: 'start_date', endDate: 'end_date', status: 'status', reflection: 'reflection',
};
export async function updateGoal(db: Q, userId: string, id: string, patch: Record<string, unknown>): Promise<GoalRow | undefined> {
  const sets: string[] = []; const params: unknown[] = [id, userId];
  for (const [k, v] of Object.entries(patch)) { const col = GOAL_COLUMN[k]; if (col) { params.push(v); sets.push(`${col} = $${params.length}`); } }
  if (sets.length) await db.query(`update journal_goals set ${sets.join(', ')}, updated_at = now() where id = $1 and user_id = $2`, params);
  return getGoal(db, userId, id);
}
export async function deleteGoal(db: Q, userId: string, id: string): Promise<boolean> {
  return ((await db.query('delete from journal_goals where id = $1 and user_id = $2', [id, userId])).rowCount ?? 0) > 0;
}
export async function recordProgress(db: Q, userId: string, goalId: string, value: number, note: string): Promise<void> {
  await db.query('insert into journal_goal_updates (id, goal_id, user_id, value, note) values ($1,$2,$3,$4,$5)', [randomUUID(), goalId, userId, value, note]);
  await db.query('update journal_goals set current_value = $3, updated_at = now() where id = $1 and user_id = $2', [goalId, userId, value]);
}
export async function listProgress(db: Q, userId: string, goalId: string) {
  return (await db.query<{ id: string; value: number; note: string; created_at: Date }>(
    'select id, value, note, created_at from journal_goal_updates where goal_id = $1 and user_id = $2 order by created_at desc, id limit 50', [goalId, userId])).rows
    .map((r) => ({ id: r.id, value: r.value, note: r.note, createdAt: r.created_at }));
}
