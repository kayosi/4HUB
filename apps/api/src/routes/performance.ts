import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { parse } from '../lib/validate.js';
import { assetSchema, dateField } from '../signals/schemas.js';
import { DIRECTIONS, TIMEFRAMES, VISIBILITIES } from '../signals/model.js';
import type { PerfFilters } from '../signals/performanceRepo.js';
import { createPerformanceCache, selectEvaluations } from '../signals/performanceCache.js';
import { groupBy, METHODOLOGY, monthOf, OUTCOMES, summarize, type Evaluated, type Group } from '../signals/performance.js';
import { lifecycleOf } from '../signals/lifecycle.js';
import { canViewFull } from '../signals/serialize.js';

const DAY_MS = 86_400_000;
const filterShape = {
  asset: assetSchema.optional(),
  direction: z.enum(DIRECTIONS).optional(),
  timeframe: z.enum(TIMEFRAMES).optional(),
  visibility: z.enum(VISIBILITIES).optional(),
  from: dateField.optional(),
  to: dateField.optional(),
};
const reportSchema = z.object(filterShape).refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'The start date must not be after the end date', path: ['from'] });
const ledgerSchema = z.object({
  ...filterShape,
  outcome: z.enum(OUTCOMES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
}).refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'The start date must not be after the end date', path: ['from'] });

const toFilters = (q: z.infer<typeof reportSchema>): PerfFilters => ({
  from: q.from, toExclusive: q.to ? new Date(q.to.getTime() + DAY_MS) : undefined, asset: q.asset, direction: q.direction, timeframe: q.timeframe, visibility: q.visibility,
});
const byVolume = (a: Group, b: Group) => b.eligible - a.eligible || a.key.localeCompare(b.key);
const rank = (e: Evaluated) => (e.signal.result_at ?? e.signal.closed_at ?? e.signal.created_at).getTime();

/**
 * The public track record. Everything here is an aggregate of recorded signals or a whitelisted line per signal; premium levels,
 * analysis, images and pips never appear for people who may not see them (same rule as the feed: signals/serialize.ts canViewFull).
 */
const performanceRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const limit = { rateLimit: { max: app.config.PERFORMANCE_REQUESTS_PER_MINUTE, timeWindow: '1 minute' } };
  // Everything below is computed from one shared, change-validated snapshot of all evaluated signals (see signals/performanceCache.ts).
  // The snapshot holds no per-viewer data; premium detail is still decided per request by canViewFull().
  const cache = createPerformanceCache(db, app.now);
  const keyOf = (f: PerfFilters) => JSON.stringify([f.from?.getTime(), f.toExclusive?.getTime(), f.asset, f.direction, f.timeframe, f.visibility]);

  app.get('/', { config: limit }, async (req, reply) => {
    const q = parse(reportSchema, req.query);
    const filters = toFilters(q);
    const snapshot = await cache.get();
    reply.header('Cache-Control', 'public, max-age=60'); // identical for everyone: aggregates only
    return snapshot.memo(keyOf(filters), () => {
      const items = selectEvaluations(snapshot.items, filters);
      return {
        methodology: METHODOLOGY,
        filters: { asset: q.asset ?? null, direction: q.direction ?? null, timeframe: q.timeframe ?? null, visibility: q.visibility ?? null, from: q.from?.toISOString().slice(0, 10) ?? null, to: q.to?.toISOString().slice(0, 10) ?? null },
        generatedAt: snapshot.builtAt,
        assets: [...snapshot.assets],
        summary: summarize(items),
        byAsset: groupBy(items, (e) => e.signal.asset, byVolume).slice(0, 25),
        byDirection: groupBy(items, (e) => e.signal.direction, byVolume),
        byVisibility: groupBy(items, (e) => e.signal.visibility, byVolume),
        byMonth: groupBy(items, (e) => monthOf(e.signal.created_at), (a, b) => a.key.localeCompare(b.key)),
      };
    });
  });

  app.get('/signals', { config: limit }, async (req, reply) => {
    const q = parse(ledgerSchema, req.query);
    const all = selectEvaluations((await cache.get()).items, toFilters(q)); // a fresh array: sorting below never touches the shared snapshot
    const rows = (q.outcome ? all.filter((e) => e.outcome === q.outcome) : all).sort((a, b) => rank(b) - rank(a) || (a.signal.id < b.signal.id ? 1 : -1));
    const page = rows.slice(q.offset, q.offset + q.limit);
    reply.header('Cache-Control', 'private, no-cache'); // premium detail depends on who is asking
    return {
      signals: page.map((e) => {
        const s = e.signal;
        const base = {
          id: s.id, asset: s.asset, direction: s.direction, timeframe: s.timeframe, visibility: s.visibility, outcome: e.outcome, result: s.result, lifecycle: lifecycleOf(s),
          createdAt: s.created_at, entryReachedAt: s.entry_reached_at, resultAt: s.result_at, closedAt: s.closed_at, corrected: e.corrected,
        };
        // Premium specifics (the level-based numbers and pips) only for people who may see that signal.
        return canViewFull(s, req.user)
          ? { ...base, locked: false as const, tpLevel: s.tp_level, pips: s.pips, plannedRR: e.plannedRR === null ? null : Math.round(e.plannedRR * 100) / 100, realizedR: e.realizedR === null ? null : Math.round(e.realizedR * 100) / 100 }
          : { ...base, locked: true as const };
      }),
      total: rows.length, limit: q.limit, offset: q.offset, hasMore: q.offset + page.length < rows.length,
    };
  });
};
export default performanceRoutes;
