import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireRole } from '../plugins/auth.js';
import { parse } from '../lib/validate.js';
import { notFound } from '../errors.js';
import { findUserById } from '../db/repos.js';
import { adminUserView } from './auth.js';
import { countReportsByStatus, getActiveRestrictions } from '../moderation/repo.js';
import { restrictionSummary } from '../moderation/feedback.js';
import { searchTerms } from '../marketplace/schemas.js';
import { downloadStats } from '../marketplace/purchaseRepo.js';
import { redact } from '../admin/redact.js';
import type { Db } from '../db/index.js';

type Q = Pick<Db, 'query'>;
const page = { limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).max(100_000).default(0) };
const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max).optional().transform((s) => s || undefined);
const date = z.string().datetime({ offset: true }).optional();
const toId = (raw: string) => { const r = uuid.safeParse(raw); if (!r.success) throw notFound('Not found'); return r.data; };

async function grouped(db: Q, sql: string, params: unknown[] = []): Promise<Record<string, number>> {
  const { rows } = await db.query<{ k: string; n: string | number }>(sql, params);
  return Object.fromEntries(rows.map((r) => [r.k, Number(r.n)]));
}
async function count(db: Q, sql: string, params: unknown[] = []): Promise<number> {
  return Number((await db.query<{ n: string | number }>(sql, params)).rows[0]?.n ?? 0);
}

/** Read-only administration views. Every route is admin-only; every list is paginated and every filter is validated. */
const adminPlatformRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));

  // ---- dashboard: real counts from existing tables, nothing synthetic ----
  app.get('/dashboard', async () => {
    const now = app.now();
    const [reports, activeSuspensions, activeMutes, subscriptions] = await Promise.all([
      countReportsByStatus(db),
      count(db, "select count(*) as n from user_restrictions where type = 'suspended' and lifted_at is null and (expires_at is null or expires_at > $1)", [now]),
      count(db, "select count(*) as n from user_restrictions where type = 'muted' and lifted_at is null and (expires_at is null or expires_at > $1)", [now]),
      count(db, 'select count(*) as n from subscriptions where revoked_at is null and current_period_end > $1', [now]),
    ]);
    return {
      users: { total: await count(db, 'select count(*) as n from users'), activeSuspensions, activeMutes },
      subscriptions: { active: subscriptions },
      payments: await grouped(db, 'select status as k, count(*) as n from payments group by status'),
      signals: await grouped(db, 'select status as k, count(*) as n from signals group by status'),
      rooms: { active: await count(db, 'select count(*) as n from community_rooms where archived_at is null'), archived: await count(db, 'select count(*) as n from community_rooms where archived_at is not null') },
      reports,
      products: await grouped(db, 'select status as k, count(*) as n from marketplace_products group by status'),
      purchases: await grouped(db, 'select status as k, count(*) as n from marketplace_purchases group by status'),
      licenses: await grouped(db, 'select status as k, count(*) as n from marketplace_licenses group by status'),
      reviews: await grouped(db, 'select status as k, count(*) as n from marketplace_reviews group by status'),
      audit: { last24h: await count(db, 'select count(*) as n from audit_log where created_at > $1', [new Date(now.getTime() - 86_400_000)]) },
    };
  });

  // ---- one user, administration view (whitelisted fields only) ----
  app.get('/users/:id', async (req) => {
    const id = toId((req.params as { id: string }).id);
    const u = await findUserById(db, id);
    if (!u) throw notFound('User not found');
    const now = app.now();
    const views = await app.billing.subscriptionsView(id);
    const r = await getActiveRestrictions(db, id, now);
    const { rows: recent } = await db.query<{ id: string; action: string; created_at: Date }>(
      "select id, action, created_at from audit_log where entity_type = 'user' and entity_id = $1 order by created_at desc, id desc limit 10", [id]);
    return {
      user: { ...adminUserView(u), country: u.country, tradingExperience: u.trading_experience },
      subscriptions: views.map((v) => ({ tier: v.sub.tier, plan: v.plan?.name ?? null, status: v.state.status, periodEnd: v.sub.current_period_end, source: v.sub.source })),
      restrictions: { muted: r.muted ? restrictionSummary(r.muted) : null, suspended: r.suspended ? restrictionSummary(r.suspended) : null },
      counts: {
        payments: await count(db, 'select count(*) as n from payments where user_id = $1', [id]),
        purchases: await count(db, 'select count(*) as n from marketplace_purchases where user_id = $1', [id]),
        licenses: await count(db, 'select count(*) as n from marketplace_licenses l join marketplace_purchases p on p.id = l.purchase_id where p.user_id = $1', [id]),
      },
      recentActivity: recent.map((a) => ({ id: a.id, action: a.action, at: a.created_at })),
    };
  });

  // ---- subscriptions: status is derived by the one billing rule, never stored ----
  app.get('/subscriptions', async (req) => {
    const f = parse(z.object({ ...page, q: text(100), tier: z.string().trim().max(40).optional(), source: z.enum(['payment', 'admin_grant']).optional(), status: z.enum(['active', 'grace', 'expired', 'cancelled']).optional() }), req.query);
    const clauses: string[] = []; const params: unknown[] = [];
    const add = (sql: string, v: unknown) => { params.push(v); clauses.push(sql.replace('?', `$${params.length}`)); };
    if (f.tier) add('s.tier = ?', f.tier);
    if (f.source) add('s.source = ?', f.source);
    for (const t of searchTerms(f.q)) { params.push(`%${t}%`); clauses.push(`(lower(u.email) like $${params.length} or lower(u.display_name) like $${params.length})`); }
    const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
    // The derived-status filter is applied after loading the (indexed, filtered) candidates, so it always agrees with subscriptionState().
    const { rows } = await db.query<{ id: string; user_id: string; email: string; display_name: string; tier: string; plan_name: string | null; source: string; current_period_end: Date; cancel_at_period_end: boolean; revoked_at: Date | null; last_failed_payment_at: Date | null }>(
      `select s.id, s.user_id, u.email, u.display_name, s.tier, pl.name as plan_name, s.source, s.current_period_end, s.cancel_at_period_end, s.revoked_at, s.last_failed_payment_at
         from subscriptions s join users u on u.id = s.user_id left join plans pl on pl.id = s.plan_id ${where} order by s.updated_at desc, s.id desc limit 2000`, params);
    const shaped = rows.map((r) => ({ r, state: app.billing.describeSubscription(r) })).filter((x) => !f.status || x.state.status === f.status);
    return {
      total: shaped.length, limit: f.limit, offset: f.offset,
      subscriptions: shaped.slice(f.offset, f.offset + f.limit).map(({ r, state }) => ({
        id: r.id, user: { id: r.user_id, email: r.email, name: r.display_name }, tier: r.tier, plan: r.plan_name, source: r.source,
        status: state.status, hasAccess: state.hasAccess, periodEnd: r.current_period_end, cancelAtPeriodEnd: r.cancel_at_period_end,
      })),
    };
  });

  // ---- bot purchases and download entitlements ----
  app.get('/marketplace/purchases', async (req) => {
    const f = parse(z.object({ ...page, q: text(100), status: z.enum(['pending', 'completed', 'failed', 'cancelled', 'refunded']).optional(), source: z.enum(['payment', 'free']).optional() }), req.query);
    const clauses: string[] = []; const params: unknown[] = [];
    if (f.status) { params.push(f.status); clauses.push(`p.status = $${params.length}`); }
    if (f.source) { params.push(f.source); clauses.push(`p.source = $${params.length}`); }
    for (const t of searchTerms(f.q)) { params.push(`%${t}%`); clauses.push(`(lower(u.email) like $${params.length} or lower(u.display_name) like $${params.length} or lower(pr.name) like $${params.length})`); }
    const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
    const total = await count(db, `select count(*) as n from marketplace_purchases p join users u on u.id = p.user_id join marketplace_products pr on pr.id = p.product_id ${where}`, params);
    const { rows } = await db.query<{ id: string; status: string; source: string; amount_minor: number; currency: string; created_at: Date; completed_at: Date | null; revoked_at: Date | null; revoke_reason: string | null; user_id: string; email: string; display_name: string; product_id: string; product_name: string }>(
      `select p.id, p.status, p.source, p.amount_minor, p.currency, p.created_at, p.completed_at, p.revoked_at, p.revoke_reason, p.user_id, u.email, u.display_name, p.product_id, pr.name as product_name
         from marketplace_purchases p join users u on u.id = p.user_id join marketplace_products pr on pr.id = p.product_id ${where}
        order by p.created_at desc, p.id desc limit $${params.length + 1} offset $${params.length + 2}`, [...params, f.limit, f.offset]);
    const stats = await downloadStats(db, rows.map((r) => r.id));
    return {
      total, limit: f.limit, offset: f.offset,
      purchases: rows.map((r) => ({
        id: r.id, status: r.status, source: r.source, amountMinor: Number(r.amount_minor), currency: r.currency, createdAt: r.created_at, completedAt: r.completed_at,
        // Same rule as findEntitlement(): completed and not revoked.
        entitled: r.status === 'completed' && r.revoked_at === null, revokedAt: r.revoked_at, revokeReason: r.revoke_reason,
        user: { id: r.user_id, email: r.email, name: r.display_name }, product: { id: r.product_id, name: r.product_name },
        downloads: stats.get(r.id)?.count ?? 0, lastDownloadAt: stats.get(r.id)?.last ?? null,
      })),
    };
  });

  // ---- audit history (read-only; secrets masked) ----
  app.get('/audit-logs', async (req) => {
    const f = parse(z.object({ ...page, action: text(80), entityType: text(60), entityId: text(80), actorId: uuid.optional(), q: text(80), from: date, to: date }), req.query);
    const clauses: string[] = []; const params: unknown[] = [];
    const add = (sql: string, v: unknown) => { params.push(v); clauses.push(sql.replace('?', `$${params.length}`)); };
    if (f.action) add('a.action = ?', f.action);
    if (f.entityType) add('a.entity_type = ?', f.entityType);
    if (f.entityId) add('a.entity_id = ?', f.entityId);
    if (f.actorId) add('a.actor_id = ?', f.actorId);
    if (f.from) add('a.created_at >= ?', new Date(f.from));
    if (f.to) add('a.created_at <= ?', new Date(f.to));
    for (const t of searchTerms(f.q)) { params.push(`%${t}%`); clauses.push(`(lower(a.action) like $${params.length} or lower(a.entity_type) like $${params.length})`); }
    const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
    const total = await count(db, `select count(*) as n from audit_log a ${where}`, params);
    const { rows } = await db.query<{ id: string; action: string; entity_type: string; entity_id: string | null; data: unknown; created_at: Date; actor_id: string | null; actor_email: string | null; actor_name: string | null }>(
      `select a.id, a.action, a.entity_type, a.entity_id, a.data, a.created_at, a.actor_id, u.email as actor_email, u.display_name as actor_name
         from audit_log a left join users u on u.id = a.actor_id ${where}
        order by a.created_at desc, a.id desc limit $${params.length + 1} offset $${params.length + 2}`, [...params, f.limit, f.offset]);
    return {
      total, limit: f.limit, offset: f.offset,
      entries: rows.map((r) => ({
        id: r.id, action: r.action, entityType: r.entity_type, entityId: r.entity_id, at: r.created_at,
        actor: r.actor_id ? { id: r.actor_id, email: r.actor_email, name: r.actor_name } : null,
        data: redact(typeof r.data === 'string' ? JSON.parse(r.data) : r.data),
      })),
    };
  });
};

export default adminPlatformRoutes;
