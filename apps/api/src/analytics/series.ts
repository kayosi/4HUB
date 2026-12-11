import type { Db } from '../db/index.js';
import type { Range } from './range.js';

type Q = Pick<Db, 'query'>;
export interface SeriesQuery {
  /** `from ... [joins]` fragment WITHOUT the leading "from". */
  source: string;
  /** Qualified timestamp column the range and the buckets apply to. */
  time: string;
  /** Extra fixed SQL conditions (positional parameters start at $1 and must match `params`). */
  where?: string;
  params?: unknown[];
  /** Name -> SQL aggregate, e.g. { n: 'count(*)', gross: 'sum(p.amount_minor)' }. Fixed strings written in code, never request values. */
  measures: Record<string, string>;
  /** Optional extra grouping columns, e.g. ['p.currency']. Returned under the same name after the last dot. */
  groups?: string[];
}
export interface SeriesRow { bucket: number; group: Record<string, string>; values: Record<string, number> }

const nz = (v: unknown) => Number(v ?? 0);

/**
 * Counts and sums per time bucket in ONE grouped query. The bucket is a CASE over the exact UTC edges computed in range.ts, so it needs no
 * date functions (portable to PostgreSQL and the test database) and boundaries are identical to the range the person asked for.
 * Returns sparse rows; callers zero-fill with `fill()`. Nothing is loaded except one row per (bucket, group).
 */
export async function bucketed(db: Q, range: Range, q: SeriesQuery): Promise<SeriesRow[]> {
  const params = [...(q.params ?? [])];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const lo = add(range.from); const hi = add(range.toExclusive);
  const whens = range.buckets.slice(0, -1).map((b, i) => `when ${q.time} < ${add(b.end)} then ${i}`).join(' ');
  // A one-bucket range (a single day or month) needs no CASE at all; `case else 0 end` is not valid SQL.
  const bucket = range.buckets.length === 1 ? '0' : `case ${whens} else ${range.buckets.length - 1} end`;
  const groups = q.groups ?? [];
  const names = Object.keys(q.measures);
  const select = [`${bucket} as bucket`, ...groups.map((g, i) => `${g} as g${i}`), ...names.map((n) => `${q.measures[n]} as m_${n}`)].join(', ');
  const groupBy = [...(range.buckets.length === 1 ? [] : [bucket]), ...groups].join(', ');
  const sql = `select ${select} from ${q.source} where ${q.time} >= ${lo} and ${q.time} < ${hi}${q.where ? ` and (${q.where})` : ''} ${groupBy ? `group by ${groupBy}` : ''}`;
  const { rows } = await db.query<Record<string, unknown>>(sql, params);
  return rows.map((r) => ({
    bucket: nz(r.bucket),
    group: Object.fromEntries(groups.map((g, i) => [g.split('.').pop()!, String(r[`g${i}`])])),
    values: Object.fromEntries(names.map((n) => [n, nz(r[`m_${n}`])])),
  }));
}

/** One point per bucket, zero where no records exist. Zero here means "no records in that period", which is a fact, not an estimate. */
export type Point<K extends string> = { bucket: string; start: string; end: string } & { [P in K]: number };
export function fill<K extends string>(range: Range, rows: SeriesRow[], measures: readonly K[]): Point<K>[] {
  return range.buckets.map((b, i) => {
    const values = Object.fromEntries(measures.map((m) => [m, rows.filter((r) => r.bucket === i).reduce((sum, r) => sum + (r.values[m] ?? 0), 0)]));
    return { bucket: b.key, start: b.start.toISOString(), end: b.end.toISOString(), ...values } as Point<K>;
  });
}
