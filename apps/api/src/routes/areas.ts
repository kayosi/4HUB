import { countReportsByStatus, listActiveRestrictionsForUsers } from '../moderation/repo.js';
import { restrictionSummary } from '../moderation/feedback.js';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireCapability, requireRole } from '../plugins/auth.js';
import { countUsersByRole, findUserById, searchUsers, updateRole } from '../db/repos.js';
import { withTransaction } from '../db/index.js';
import { audit } from '../billing/repo.js';
import { searchTerms } from '../marketplace/schemas.js';
import { adminUserView } from './auth.js';
import { ROLES } from '../auth/roles.js';
import { badRequest, notFound } from '../errors.js';
import { can } from '../auth/access.js';
import { listSubscriptionsForUsers } from '../billing/repo.js';
import { buildEntitlement } from '../billing/subscriptions.js';
import { parse } from '../lib/validate.js';

/** Member area: any signed-in user. Premium content is gated server-side. */
export const memberRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.get('/overview', async (req) => ({
    greeting: req.user!.display_name,
    role: req.user!.role,
    premium: can(req.user, 'premium_signals'),
    // Later modules (signals, courses, community) will populate this list.
    items: [] as unknown[],
  }));

  app.get('/premium', { preHandler: requireCapability('premium_signals') }, async () => ({ items: [] }));
};

/** Moderation area: moderators and admins. */
export const moderationRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireRole('moderator', 'admin'));
  // The moderation queue itself lives in routes/moderation.ts; this is the dashboard summary.
  app.get('/overview', async () => ({ queue: [] as unknown[], reports: await countReportsByStatus(app.db) }));
};

/** Admin area: admins only. */
export const adminRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireRole('admin'));

  app.get('/overview', async () => ({ usersByRole: await countUsersByRole(app.db) }));

  app.get('/users', async (req) => {
    const q = parse(
      z.object({
        limit: z.coerce.number().int().min(1).max(100).default(25),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
        q: z.string().trim().max(100).optional(),
        role: z.enum(ROLES).optional(),
        restriction: z.enum(['suspended', 'muted']).optional(),
      }),
      req.query,
    );
    const { rows, total } = await searchUsers(app.db, { q: searchTerms(q.q), role: q.role, restriction: q.restriction, now: app.now() }, q.limit, q.offset);
    const subs = await listSubscriptionsForUsers(app.db, rows.map((r) => r.id));
    const now = app.now();
    const restrictions = await listActiveRestrictionsForUsers(app.db, rows.map((r) => r.id), now);
    return {
      users: rows.map((u) => {
        const ent = buildEntitlement(subs.filter((s) => s.user_id === u.id), now, app.config.SUBSCRIPTION_GRACE_DAYS);
        // "Has a paid subscription" (informational); content access itself is only ever decided by can().
        const r = restrictions.get(u.id);
        return {
          ...adminUserView(u), premium: ent.tier !== 'free',
          restrictions: { muted: r?.muted ? restrictionSummary(r.muted) : null, suspended: r?.suspended ? restrictionSummary(r.suspended) : null },
        };
      }),
      limit: q.limit, offset: q.offset, total,
    };
  });

  // Staff roles only. Premium is a subscription (grant it via /admin/users/:id/subscription/grant).
  // Roles are re-read from the database on every request, so a change takes effect immediately.
  app.patch('/users/:id/role', async (req) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) throw notFound('User not found');
    const { role, reason } = parse(z.object({ role: z.enum(ROLES), reason: z.string().trim().min(3).max(300).optional() }).strict(), req.body);
    if (id.data === req.user!.id) throw badRequest('You cannot change your own role');
    // Read, change and audit in one transaction. A no-op (same role) writes nothing, so retries are harmless.
    const updated = await withTransaction(app.db, async (tx) => {
      const target = await findUserById(tx, id.data);
      if (!target) throw notFound('User not found');
      if (target.role === role) return target;
      const row = (await updateRole(tx, id.data, role))!;
      await audit(tx, { actorId: req.user!.id, action: 'user.role_changed', entityType: 'user', entityId: id.data, data: { from: target.role, to: role, ...(reason ? { reason } : {}) } });
      return row;
    });
    return { user: adminUserView(updated) };
  });
};
