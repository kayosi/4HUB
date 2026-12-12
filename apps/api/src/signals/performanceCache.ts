import type { Db } from '../db/index.js';
import { listAssets } from './repo.js';
import { loadEvaluations, type PerfFilters } from './performanceRepo.js';
import type { Evaluated } from './performance.js';

type Q = Pick<Db, 'query'>;

/** A snapshot is never older than this, whatever the fingerprint says (same bound as the report's public `Cache-Control: max-age=60`). */
export const SNAPSHOT_MAX_AGE_MS = 60_000;
/** Distinct filter combinations whose finished report is remembered per snapshot. Reports are small (about 10 KB). */
const MAX_REPORTS = 64;

export interface PerformanceSnapshot {
  /** Every signal, evaluated, oldest first. Shared between requests: never mutate it, always work on the copy `select()` returns. */
  readonly items: readonly Evaluated[];
  readonly assets: readonly string[];
  readonly builtAt: Date;
  /** Returns the report for these filters, building it once per snapshot. The same snapshot always yields the same report. */
  memo<T>(key: string, build: () => T): T;
}

export interface PerformanceCache {
  /** The current snapshot, rebuilt first if any signal or signal update changed since it was built, or if it is older than the maximum age. */
  get(): Promise<PerformanceSnapshot>;
}

/**
 * What the public track record is computed from is the same for every visitor (the per-viewer part, premium detail, is applied later by the
 * serializers), so it is loaded and classified once and reused. Rebuilding the list costs about 65 ms of database and parsing work per 6,000
 * signals, on the Node event loop, for every anonymous request.
 *
 * Correctness rests on a fingerprint that is read on EVERY request (two indexed-size aggregates, about 3 ms): the number of signals and updates
 * and the newest `updated_at` / update time. Every outcome, correction, edit, note or publication inserts a `signal_updates` row or touches
 * `signals.updated_at`, so any change shows up there; it does not depend on which code path wrote it. The fingerprint is read BEFORE the data, so a
 * write that lands in between only causes one extra rebuild, never a stale answer. The age limit is a backstop for the one thing a fingerprint
 * cannot see (a transaction that commits an older timestamp after a newer one was observed).
 *
 * One cache per application instance (not module state), so separate apps and databases never share results.
 */
export function createPerformanceCache(db: Q, now: () => Date): PerformanceCache {
  let current: { fingerprint: string; snapshot: PerformanceSnapshot } | undefined;
  let building: { fingerprint: string; promise: Promise<PerformanceSnapshot> } | undefined;

  const fingerprint = async (): Promise<string> => {
    const [s, u] = await Promise.all([
      db.query<{ n: string; at: Date | null }>('select count(*) as n, max(updated_at) as at from signals'),
      db.query<{ n: string; at: Date | null }>('select count(*) as n, max(created_at) as at from signal_updates'),
    ]);
    const at = (d: Date | null | undefined) => (d ? new Date(d).getTime() : 0);
    return `${s.rows[0]?.n}:${at(s.rows[0]?.at)}:${u.rows[0]?.n}:${at(u.rows[0]?.at)}`;
  };

  const build = async (): Promise<PerformanceSnapshot> => {
    const [items, assets] = await Promise.all([loadEvaluations(db, {}), listAssets(db)]);
    // The track record never reads the free text. Dropping it keeps the long-lived snapshot small and means premium analysis is never
    // held in a structure that outlives the request. (These objects were created by loadEvaluations just now and belong to this snapshot.)
    for (const e of items) { e.signal.analysis = ''; e.signal.teaser = ''; }
    const reports = new Map<string, unknown>();
    return {
      items, assets, builtAt: now(),
      memo<T>(key: string, make: () => T): T {
        if (reports.has(key)) return reports.get(key) as T;
        const value = make();
        if (reports.size >= MAX_REPORTS) reports.delete(reports.keys().next().value as string);
        reports.set(key, value);
        return value;
      },
    };
  };

  return {
    async get() {
      const fp = await fingerprint();
      if (current && current.fingerprint === fp && now().getTime() - current.snapshot.builtAt.getTime() < SNAPSHOT_MAX_AGE_MS) return current.snapshot;
      // Concurrent requests that need the same rebuild share one (otherwise a burst of visitors would each pay for it).
      if (building && building.fingerprint === fp) return building.promise;
      const promise = build().then((snapshot) => { current = { fingerprint: fp, snapshot }; return snapshot; }).finally(() => { if (building?.promise === promise) building = undefined; });
      building = { fingerprint: fp, promise };
      return promise;
    },
  };
}

/** The same selection `loadEvaluations(db, filters)` makes in SQL, applied to the shared list. Always returns a new array. */
export function selectEvaluations(items: readonly Evaluated[], f: PerfFilters): Evaluated[] {
  return items.filter(({ signal: s }) =>
    (!f.from || s.created_at >= f.from) && (!f.toExclusive || s.created_at < f.toExclusive) &&
    (!f.asset || s.asset === f.asset) && (!f.direction || s.direction === f.direction) &&
    (!f.timeframe || s.timeframe === f.timeframe) && (!f.visibility || s.visibility === f.visibility));
}
