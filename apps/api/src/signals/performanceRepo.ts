import type { Db } from '../db/index.js';
import type { SignalRow, UpdateRow } from './model.js';
import { mapSignal } from './repo.js';
import { evaluate, type Evaluated } from './performance.js';

type Q = Pick<Db, 'query'>;

export interface PerfFilters {
  /** Inclusive start (UTC midnight of the first day). */
  from?: Date | undefined;
  /** Exclusive end (UTC midnight after the last day), so the last day is included in full. */
  toExclusive?: Date | undefined;
  asset?: string | undefined;
  direction?: string | undefined;
  timeframe?: string | undefined;
  visibility?: string | undefined;
}

/** Fixed SQL fragments with positional parameters: request values are never concatenated into SQL. */
function where(f: PerfFilters): { sql: string; vals: unknown[] } {
  const parts: string[] = [];
  const vals: unknown[] = [];
  const add = (sql: string, v: unknown) => { vals.push(v); parts.push(sql.replace('?', `$${vals.length}`)); };
  if (f.from) add('s.created_at >= ?', f.from);
  if (f.toExclusive) add('s.created_at < ?', f.toExclusive);
  if (f.asset) add('s.asset = ?', f.asset);
  if (f.direction) add('s.direction = ?', f.direction);
  if (f.timeframe) add('s.timeframe = ?', f.timeframe);
  if (f.visibility) add('s.visibility = ?', f.visibility);
  return { sql: parts.length ? `where ${parts.join(' and ')}` : '', vals };
}

/**
 * Every signal in the selection with its outcome classified. Loads the selection once; the caller derives the summary, the breakdowns and the
 * ledger from the same list, so they can never disagree with each other.
 */
export async function loadEvaluations(db: Q, f: PerfFilters): Promise<Evaluated[]> {
  const { sql, vals } = where(f);
  const signals = (await db.query<SignalRow>(`select s.* from signals s ${sql} order by s.created_at asc, s.id asc`, vals)).rows.map(mapSignal);
  if (signals.length === 0) return [];
  const joined = `from signal_updates u join signals s on s.id = u.signal_id ${sql}`;
  const levelChanges = (await db.query<Pick<UpdateRow, 'signal_id' | 'changes' | 'created_at'>>(
    `select u.signal_id, u.changes, u.created_at ${joined}${sql ? ' and' : ' where'} u.kind in ('edited', 'sl_moved', 'tp_updated')`, vals)).rows;
  const corrected = new Set((await db.query<{ signal_id: string }>(
    `select distinct u.signal_id ${joined}${sql ? ' and' : ' where'} u.kind = 'outcome_corrected'`, vals)).rows.map((r) => r.signal_id));
  const byId = new Map<string, Pick<UpdateRow, 'changes' | 'created_at'>[]>();
  for (const c of levelChanges) (byId.get(c.signal_id) ?? byId.set(c.signal_id, []).get(c.signal_id)!).push(c);
  return signals.map((s) => evaluate(s, byId.get(s.id) ?? [], corrected.has(s.id)));
}
