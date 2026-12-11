import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireRole } from '../plugins/auth.js';
import { parse } from '../lib/validate.js';
import { assetSchema } from '../signals/schemas.js';
import { DIRECTIONS, TIMEFRAMES, VISIBILITIES } from '../signals/model.js';
import { buildRange, describeRange, rangeShape } from '../analytics/range.js';
import { COMMON, COMMUNITY_DEFINITIONS, MARKETPLACE_DEFINITIONS, REVENUE_DEFINITIONS, SIGNAL_DEFINITIONS, USER_DEFINITIONS } from '../analytics/definitions.js';
import { usersReport } from '../analytics/users.js';
import { revenueReport } from '../analytics/revenue.js';
import { signalsReport } from '../analytics/signals.js';
import { marketplaceReport } from '../analytics/marketplace.js';
import { communityReport } from '../analytics/community.js';

const rangeQuery = z.object(rangeShape);
const signalQuery = z.object({
  ...rangeShape,
  asset: assetSchema.optional(),
  direction: z.enum(DIRECTIONS).optional(),
  timeframe: z.enum(TIMEFRAMES).optional(),
  visibility: z.enum(VISIBILITIES).optional(),
});

/**
 * Administrator analytics. Read-only, admin-only, aggregate-only: no report contains an email, a name, a payment reference or any
 * other personal detail. Every report states its range (UTC) and returns the definitions of its metrics.
 *
 * Responses are not cached: these are infrequent admin reads, results must be current, and a stale revenue figure is worse than a
 * slow one. Revisit with measurements before adding a cache.
 */
const adminAnalyticsRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));
  app.addHook('onSend', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store'); });
  const envelope = (range: ReturnType<typeof buildRange>, definitions: unknown) => ({ range: describeRange(range), generatedAt: app.now(), note: COMMON, definitions });

  app.get('/users', async (req) => {
    const range = buildRange(app.now(), parse(rangeQuery, req.query));
    return { ...envelope(range, USER_DEFINITIONS), ...(await usersReport(db, app.now(), app.config.SUBSCRIPTION_GRACE_DAYS, range)) };
  });
  app.get('/revenue', async (req) => {
    const range = buildRange(app.now(), parse(rangeQuery, req.query));
    return { ...envelope(range, REVENUE_DEFINITIONS), ...(await revenueReport(db, app.now(), app.config.SUBSCRIPTION_GRACE_DAYS, range)) };
  });
  app.get('/signals', async (req) => {
    const q = parse(signalQuery, req.query);
    const range = buildRange(app.now(), q);
    return { ...envelope(range, SIGNAL_DEFINITIONS), ...(await signalsReport(db, range, { asset: q.asset, direction: q.direction, timeframe: q.timeframe, visibility: q.visibility })) };
  });
  app.get('/marketplace', async (req) => {
    const range = buildRange(app.now(), parse(rangeQuery, req.query));
    return { ...envelope(range, MARKETPLACE_DEFINITIONS), ...(await marketplaceReport(db, range)) };
  });
  app.get('/community', async (req) => {
    const range = buildRange(app.now(), parse(rangeQuery, req.query));
    return { ...envelope(range, COMMUNITY_DEFINITIONS), ...(await communityReport(db, range)) };
  });
};

export default adminAnalyticsRoutes;
