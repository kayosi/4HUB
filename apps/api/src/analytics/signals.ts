import type { Db } from '../db/index.js';
import { loadEvaluations, type PerfFilters } from '../signals/performanceRepo.js';
import { count, groupBy, METHODOLOGY, summarize, type Group } from '../signals/performance.js';
import type { Range } from './range.js';

const byVolume = (a: Group, b: Group) => b.eligible - a.eligible || a.key.localeCompare(b.key);

/** Reuses the public track-record calculation unchanged: same loader, same classification, same summary. Nothing is recomputed here. */
export async function signalsReport(db: Db, range: Range, filter: Pick<PerfFilters, 'asset' | 'direction' | 'timeframe' | 'visibility'>) {
  const items = await loadEvaluations(db, { ...filter, from: range.from, toExclusive: range.toExclusive });
  const series = range.buckets.map((b) => {
    const c = count(items.filter((i) => i.signal.created_at.getTime() >= b.start.getTime() && i.signal.created_at.getTime() < b.end.getTime()));
    return { bucket: b.key, start: b.start.toISOString(), end: b.end.toISOString(), published: c.eligible, wins: c.win, losses: c.loss, breakeven: c.breakeven, unscored: c.unscored, open: c.open, cancelled: c.cancelled, expired: c.expired };
  });
  return {
    filters: { asset: filter.asset ?? null, direction: filter.direction ?? null, timeframe: filter.timeframe ?? null, visibility: filter.visibility ?? null },
    methodology: METHODOLOGY,
    summary: summarize(items),
    series,
    byAsset: groupBy(items, (e) => e.signal.asset, byVolume).slice(0, 25),
    byDirection: groupBy(items, (e) => e.signal.direction, byVolume),
    byVisibility: groupBy(items, (e) => e.signal.visibility, byVolume),
    unavailable: [{ metric: 'strategy', reason: 'Signals are not tagged with a strategy, so performance cannot be split by strategy.' }],
  };
}
