import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { countRows, get, makeApp, send, setup, type Ctx } from './helpers.js';
import { audit } from '../src/billing/repo.js';
import { buyAndPay, forSale } from './marketplace-purchase-helpers.js';

const A = '/api/admin';
const ROLES = ['free', 'premium', 'moderator', 'admin'] as const;

// Every endpoint added by the admin dashboard (Prompt 6A). The authorization matrix test also covers the bare list URLs.
const GETS = ['/dashboard', '/subscriptions', '/marketplace/purchases', '/audit-logs', '/users', `/users/${randomUUID()}`];

describe('admin dashboard: authorization', () => {
  it('rejects visitors with 401 and every non-admin role with 403, on every new endpoint', async () => {
    const ctx = await setup();
    for (const path of GETS) {
      expect((await ctx.app.inject({ method: 'GET', url: A + path })).statusCode, `visitor ${path}`).toBe(401);
      for (const role of ROLES.filter((r) => r !== 'admin')) expect((await get(ctx, A + path, ctx.cookies[role])).statusCode, `${role} ${path}`).toBe(403);
    }
    for (const path of GETS.slice(0, 5)) expect((await get(ctx, A + path, ctx.cookies.admin)).statusCode, `admin ${path}`).toBe(200);
  });

  it('answers 404 (not 500) for malformed or unknown user ids', async () => {
    const ctx = await setup();
    expect((await get(ctx, `${A}/users/not-a-uuid`, ctx.cookies.admin)).statusCode).toBe(404);
    expect((await get(ctx, `${A}/users/${randomUUID()}`, ctx.cookies.admin)).statusCode).toBe(404);
  });
});

describe('admin dashboard: summary', () => {
  it('reports real counts from existing tables', async () => {
    const ctx = await setup();
    const d = (await get(ctx, `${A}/dashboard`, ctx.cookies.admin)).json();
    expect(d.users.total).toBe(4);
    expect(d.subscriptions.active).toBe(1); // the seeded premium member
    expect(d.reports).toMatchObject({ open: 0 });
    expect(d.users.activeSuspensions).toBe(0);
    await send(ctx, 'POST', `${A}/users/${ctx.users.free.id}/restrictions`, ctx.cookies.admin, { type: 'suspended', reason: 'Spam accounts' });
    expect((await get(ctx, `${A}/dashboard`, ctx.cookies.admin)).json().users.activeSuspensions).toBe(1);
  });
});

describe('admin dashboard: user search, filters and pagination', () => {
  it('searches by name or email, filters by role and restriction, and reports the total', async () => {
    const ctx = await setup();
    const list = async (qs: string) => (await get(ctx, `${A}/users?${qs}`, ctx.cookies.admin)).json() as { users: { email: string }[]; total: number };
    expect((await list('q=moderator')).users.map((u) => u.email)).toEqual(['moderator@example.com']);
    expect((await list('role=admin')).total).toBe(1);
    expect((await list('q=%25')).total).toBe(4); // a wildcard is literal text, not a pattern: it never narrows or widens results oddly
    expect((await list('q=zzz-nobody')).total).toBe(0);
    await send(ctx, 'POST', `${A}/users/${ctx.users.free.id}/restrictions`, ctx.cookies.admin, { type: 'muted', reason: 'Too noisy' });
    expect((await list('restriction=muted')).users.map((u) => u.email)).toEqual(['free@example.com']);
    expect((await list('restriction=suspended')).total).toBe(0);
    const p1 = await list('limit=3&offset=0'); const p2 = await list('limit=3&offset=3');
    expect(p1.users).toHaveLength(3); expect(p2.users).toHaveLength(1); expect(p1.total).toBe(4);
    expect(new Set([...p1.users, ...p2.users].map((u) => u.email)).size).toBe(4);
  });

  it('validates filter parameters', async () => {
    const ctx = await setup();
    for (const qs of ['role=superuser', 'restriction=banned', 'limit=0', 'limit=101', 'offset=-1', 'limit=abc']) {
      expect((await get(ctx, `${A}/users?${qs}`, ctx.cookies.admin)).statusCode, qs).toBe(400);
    }
  });

  it('never returns password hashes, sessions or tokens in list or detail', async () => {
    const ctx = await setup();
    const list = (await get(ctx, `${A}/users`, ctx.cookies.admin)).body;
    const detail = (await get(ctx, `${A}/users/${ctx.users.premium.id}`, ctx.cookies.admin)).body;
    for (const body of [list, detail]) expect(body).not.toMatch(/password|token|argon2|session/i);
  });

  it('shows one user with subscription, restrictions and counts', async () => {
    const ctx = await setup();
    const d = (await get(ctx, `${A}/users/${ctx.users.premium.id}`, ctx.cookies.admin)).json();
    expect(d.user.email).toBe('premium@example.com');
    expect(d.subscriptions[0]).toMatchObject({ tier: 'premium', status: 'active' });
    expect(d.restrictions).toEqual({ muted: null, suspended: null });
    expect(d.counts).toEqual({ payments: 0, purchases: 0, licenses: 0 });
  });
});

describe('admin dashboard: protected role changes', () => {
  const role = (ctx: Ctx, id: string, body: object, cookie = ctx.cookies.admin) => send(ctx, 'PATCH', `${A}/users/${id}/role`, cookie, body);

  it('audits a change with before, after and reason, and the audit viewer shows it', async () => {
    const ctx = await setup();
    const res = await role(ctx, ctx.users.free.id, { role: 'moderator', reason: 'Joins the moderation team' });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.role).toBe('moderator');
    const log = (await get(ctx, `${A}/audit-logs?action=user.role_changed`, ctx.cookies.admin)).json();
    expect(log.total).toBe(1);
    expect(log.entries[0]).toMatchObject({ action: 'user.role_changed', entityType: 'user', entityId: ctx.users.free.id, actor: { id: ctx.users.admin.id }, data: { from: 'free', to: 'moderator', reason: 'Joins the moderation team' } });
  });

  it('writes nothing for a no-op, refuses self changes and unknown fields, and is closed to non-admins', async () => {
    const ctx = await setup();
    expect((await role(ctx, ctx.users.free.id, { role: 'free' })).statusCode).toBe(200);
    expect(await countRows(ctx, 'audit_log', "action = 'user.role_changed'")).toBe(0);
    expect((await role(ctx, ctx.users.admin.id, { role: 'free' })).statusCode).toBe(400);
    expect((await role(ctx, ctx.users.free.id, { role: 'admin', isAdmin: true })).statusCode).toBe(400);
    expect((await role(ctx, ctx.users.free.id, { role: 'admin', reason: 'x' })).statusCode).toBe(400);
    expect((await role(ctx, ctx.users.free.id, { role: 'admin' }, ctx.cookies.moderator)).statusCode).toBe(403);
    expect((await role(ctx, ctx.users.free.id, { role: 'admin' }, ctx.cookies.premium)).statusCode).toBe(403);
    expect((await role(ctx, randomUUID(), { role: 'free' })).statusCode).toBe(404);
    expect(await countRows(ctx, 'audit_log', "action = 'user.role_changed'")).toBe(0);
  });
});

describe('admin dashboard: subscriptions', () => {
  it('lists subscriptions with the derived status, and filters by it', async () => {
    const ctx = await setup();
    const list = async (qs = '') => (await get(ctx, `${A}/subscriptions?${qs}`, ctx.cookies.admin)).json() as { total: number; subscriptions: { user: { email: string }; status: string; source: string }[] };
    expect((await list()).subscriptions[0]).toMatchObject({ user: { email: 'premium@example.com' }, status: 'active', source: 'admin_grant' });
    expect((await list('status=expired')).total).toBe(0);
    ctx.clock.advanceDays(400);
    expect((await list('status=expired')).total).toBe(1);
    expect((await list('status=active')).total).toBe(0);
    expect((await list('q=premium')).total).toBe(1);
    expect((await list('q=nobody')).total).toBe(0);
    expect((await get(ctx, `${A}/subscriptions?status=bogus`, ctx.cookies.admin)).statusCode).toBe(400);
  });
});

describe('admin dashboard: payments search', () => {
  it('keeps the existing status filter, adds payer search and a total', async () => {
    const ctx = await setup();
    const p = await forSale(ctx);
    await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const r = (await get(ctx, `${A}/billing/transactions?q=free`, ctx.cookies.admin)).json();
    expect(r.total).toBe(1); expect(r.transactions).toHaveLength(1);
    expect((await get(ctx, `${A}/billing/transactions?q=nobody`, ctx.cookies.admin)).json().total).toBe(0);
    expect((await get(ctx, `${A}/billing/transactions?status=failed`, ctx.cookies.admin)).json().total).toBe(0);
    expect((await get(ctx, `${A}/billing/transactions?status=weird`, ctx.cookies.admin)).statusCode).toBe(400);
  });
});

describe('admin dashboard: purchases and entitlements', () => {
  it('lists purchases with entitlement, download counts and search, without storage details', async () => {
    const ctx = await setup();
    const p = await forSale(ctx, { name: 'Findable Bot' });
    const paid = await buyAndPay(ctx, ctx.cookies.free, p.slug);
    const list = async (qs = '') => (await get(ctx, `${A}/marketplace/purchases?${qs}`, ctx.cookies.admin)).json() as { total: number; purchases: { id: string; status: string; entitled: boolean; downloads: number; user: { email: string }; product: { name: string } }[] };
    const all = await list();
    expect(all.purchases[0]).toMatchObject({ id: paid.purchaseId, status: 'completed', entitled: true, downloads: 0, user: { email: 'free@example.com' }, product: { name: 'Findable Bot' } });
    expect((await list('q=findable')).total).toBe(1);
    expect((await list('q=free@')).total).toBe(1);
    expect((await list('status=refunded')).total).toBe(0);
    expect((await get(ctx, `${A}/marketplace/purchases?status=bogus`, ctx.cookies.admin)).statusCode).toBe(400);
    const body = (await get(ctx, `${A}/marketplace/purchases`, ctx.cookies.admin)).body;
    expect(body).not.toMatch(/entitlement_key|storage|sha256|checksum/i);
  });
});

describe('admin dashboard: audit log', () => {
  it('filters, paginates and masks secrets in stored data', async () => {
    const ctx = await setup();
    await audit(ctx.db, { actorId: ctx.users.admin.id, action: 'test.event', entityType: 'thing', entityId: 'x1', data: { note: 'ok', apiToken: 'SECRET-TOKEN', nested: { password: 'SECRET-PW', licenseKey: '4H-SECRET', fine: 1 } } });
    for (let i = 0; i < 4; i++) await audit(ctx.db, { actorId: null, action: 'test.bulk', entityType: 'thing', entityId: `b${i}` });
    const log = async (qs: string) => (await get(ctx, `${A}/audit-logs?${qs}`, ctx.cookies.admin)).json();
    const e = (await log('action=test.event')).entries[0];
    expect(e.data).toEqual({ note: 'ok', apiToken: '[hidden]', nested: { password: '[hidden]', licenseKey: '[hidden]', fine: 1 } });
    expect(JSON.stringify(e)).not.toMatch(/SECRET/);
    expect(e.actor).toMatchObject({ email: 'admin@example.com' });
    expect((await log('action=test.bulk')).entries.every((x: { actor: unknown }) => x.actor === null)).toBe(true);
    const a = await log('entityType=thing&limit=2&offset=0'); const b = await log('entityType=thing&limit=2&offset=2');
    expect(a.total).toBe(5); expect(a.entries).toHaveLength(2); expect(b.entries).toHaveLength(2);
    expect((await log(`actorId=${ctx.users.admin.id}`)).total).toBeGreaterThanOrEqual(1);
    expect((await log('entityId=b1')).total).toBe(1);
    expect((await log('from=2999-01-01T00:00:00Z')).total).toBe(0);
    expect((await log('q=bulk')).total).toBe(4);
  });

  it('validates filters', async () => {
    const ctx = await setup();
    for (const qs of ['actorId=nope', 'from=yesterday', 'limit=500', 'offset=-5']) expect((await get(ctx, `${A}/audit-logs?${qs}`, ctx.cookies.admin)).statusCode, qs).toBe(400);
  });

  it('has no write endpoint: audit history cannot be edited or deleted through the API', async () => {
    const { app } = await makeApp();
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) expect((await app.inject({ method, url: `${A}/audit-logs` })).statusCode).toBeGreaterThanOrEqual(401);
  });
});
