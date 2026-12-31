import { describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { redactUrl } from '../src/lib/logging.js';
import { PASSWORD, countRows, loginCookie, makeApp, row, seedUser, send, setup, type Ctx } from './helpers.js';

/**
 * Prompt 6C security audit: regression tests for each confirmed finding, plus a route-guard sweep that keeps the
 * "every endpoint has a server-side guard" result of the audit true as the application grows.
 */

// ------------------------------------------------------------------------------------------------ route-guard sweep
interface Route { method: string; path: string }

/** Rebuilds "METHOD /full/path" pairs from Fastify's radix-tree dump (child segments append to their parent's prefix). */
function listRoutes(app: FastifyInstance): Route[] {
  const stack: string[] = [];
  const out: Route[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^((?:│ {3}| {4})*)[├└]── (.*)$/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    const node = /^(.*?)(?: \(([A-Z, ]+)\))?$/.exec(m[2]!)!;
    stack.length = depth;
    stack[depth] = node[1]!;
    // The tree lists a collection's root as `/x/`; it is the same endpoint as `/x`. HEAD mirrors GET and OPTIONS is the CORS plugin's preflight, not an endpoint.
    const path = stack.join('').replace(/(.)\/$/, '$1');
    for (const method of (node[2] ?? '').split(', ').filter(Boolean)) if (method !== 'HEAD' && method !== 'OPTIONS') out.push({ method, path });
  }
  return out;
}

const SAMPLE_ID = '00000000-0000-4000-8000-000000000000';
const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, SAMPLE_ID);
const call = (app: FastifyInstance, r: Route, cookie?: string) =>
  app.inject({
    method: r.method as 'GET', url: concrete(r.path),
    headers: { ...(cookie ? { cookie } : {}), ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { 'content-type': 'application/json' }) },
    ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: '{}' }),
  });

/**
 * Everything a visitor (no session) is meant to reach. Any route NOT listed here must answer a visitor with 401. When a new public
 * endpoint is added deliberately, add it here; when a new endpoint is added by mistake without a guard, this test fails.
 */
const PUBLIC_ROUTES = [
  'GET /api/health', 'GET /api/social-links',
  'POST /api/auth/register', 'POST /api/auth/login', 'POST /api/auth/password-reset/request', 'POST /api/auth/password-reset/confirm',
  'GET /api/billing/plans', 'POST /api/webhooks/payments/:provider',
  'GET /api/signals', 'GET /api/signals/assets', 'GET /api/signals/:id', 'GET /api/signals/:id/images/:imageId', 'GET /api/signals/:id/comments',
  'GET /api/marketplace/products', 'GET /api/marketplace/products/:slug', 'GET /api/marketplace/products/:slug/images/:imageId',
  'GET /api/marketplace/products/:slug/reviews', 'GET /api/marketplace/products/:slug/versions',
  'POST /api/licenses/validate', 'GET /api/performance', 'GET /api/performance/signals',
  'GET /api/rooms', 'GET /api/rooms/:slug',
  'GET /api/resources', 'POST /api/training-requests', 'GET /api/certificates/verify/:code',
];
const key = (r: Route) => `${r.method} ${r.path}`;

describe('route guards (server-side, every registered endpoint)', () => {
  it('finds the whole route table, and the public allow-list contains only real routes', async () => {
    const { app } = await makeApp();
    const routes = listRoutes(app);
    expect(routes.length).toBeGreaterThan(120);
    const known = new Set(routes.map(key));
    for (const p of PUBLIC_ROUTES) expect(known.has(p), `allow-list entry is not a real route: ${p}`).toBe(true);
  });

  it('answers a visitor with 401 on every endpoint that is not deliberately public', async () => {
    const { app } = await makeApp();
    const unguarded: string[] = [];
    for (const r of listRoutes(app).filter((x) => !PUBLIC_ROUTES.includes(key(x)))) {
      const res = await call(app, r);
      if (res.statusCode !== 401) unguarded.push(`${key(r)} -> ${res.statusCode}`);
    }
    expect(unguarded).toEqual([]);
  });

  it('refuses members (free and premium) on every admin, staff and moderation endpoint with 403', async () => {
    const ctx = await setup();
    const restricted = listRoutes(ctx.app).filter((r) => /^\/api\/(admin|staff|moderation)\//.test(r.path));
    expect(restricted.length).toBeGreaterThan(60);
    const leaks: string[] = [];
    for (const who of ['free', 'premium'] as const) {
      for (const r of restricted) {
        const res = await call(ctx.app, r, ctx.cookies[who]);
        if (res.statusCode !== 403) leaks.push(`${who} ${key(r)} -> ${res.statusCode}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('refuses moderators on every administrator-only endpoint with 403', async () => {
    const ctx = await setup();
    const adminOnly = listRoutes(ctx.app).filter((r) => r.path.startsWith('/api/admin/'));
    expect(adminOnly.length).toBeGreaterThan(50);
    const leaks: string[] = [];
    for (const r of adminOnly) {
      const res = await call(ctx.app, r, ctx.cookies.moderator);
      if (res.statusCode !== 403) leaks.push(`${key(r)} -> ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ secrets in logs
describe('credentials never reach the request log', () => {
  it('redactUrl masks the value of credential-like query parameters and nothing else', () => {
    expect(redactUrl('/api/webhooks/payments/mpesa?token=abc123')).toBe('/api/webhooks/payments/mpesa?token=REDACTED');
    expect(redactUrl('/x?page=2&token=abc&limit=5')).toBe('/x?page=2&token=REDACTED&limit=5');
    expect(redactUrl('/x?t%6Fken=abc')).toBe('/x?t%6Fken=REDACTED'); // encoded parameter names are decoded before matching
    expect(redactUrl('/x?apiKey=k&Secret=s&signature=z&password=p&code=c&sessionId=i')).toBe('/x?apiKey=REDACTED&Secret=REDACTED&signature=REDACTED&password=REDACTED&code=REDACTED&sessionId=REDACTED');
    expect(redactUrl('/api/signals?asset=xauusd&limit=20')).toBe('/api/signals?asset=xauusd&limit=20');
    expect(redactUrl('/api/health')).toBe('/api/health');
    expect(redactUrl('/x?flag&token')).toBe('/x?flag&token'); // no value, nothing to hide
  });

  it('the M-Pesa callback token is not written to the log, although the request itself still is', async () => {
    const TOKEN = 'SUPERSECRETCALLBACKTOKEN123456';
    const lines: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => { lines.push(String(chunk)); return true; }) as never);
    try {
      const ctx = await makeApp({
        LOG_LEVEL: 'info', PAYMENT_PROVIDERS: 'mock,mpesa', MPESA_CONSUMER_KEY: 'k', MPESA_CONSUMER_SECRET: 's',
        MPESA_SHORTCODE: '174379', MPESA_PASSKEY: 'p', MPESA_CALLBACK_TOKEN: TOKEN,
      });
      const res = await ctx.app.inject({ method: 'POST', url: `/api/webhooks/payments/mpesa?token=${TOKEN}`, headers: { 'content-type': 'application/json' }, payload: '{}' });
      expect(res.statusCode).toBe(401); // authentic token, but not a real callback body: rejected, and that is not what this test is about
    } finally { spy.mockRestore(); }
    const all = lines.join('');
    expect(all).not.toContain(TOKEN);
    expect(all).toContain('/api/webhooks/payments/mpesa?token=REDACTED');
  });
});

// ------------------------------------------------------------------------------------------------ password reset tokens
describe('password reset links', () => {
  const request = async (ctx: Ctx, email: string) => {
    await send(ctx, 'POST', '/api/auth/password-reset/request', undefined, { email });
    return ctx.resetTokens[email]!;
  };
  const confirm = (ctx: Ctx, token: string, password: string) => send(ctx, 'POST', '/api/auth/password-reset/confirm', undefined, { token, password });

  it('is single-use', async () => {
    const ctx = await setup();
    const t = await request(ctx, 'free@example.com');
    expect((await confirm(ctx, t, 'first-new-password-1')).statusCode).toBe(200);
    const again = await confirm(ctx, t, 'second-new-password-2');
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe('INVALID_TOKEN');
  });

  it('using one link kills every other link requested earlier (an old email cannot take the account over afterwards)', async () => {
    const ctx = await setup();
    const older = await request(ctx, 'free@example.com');
    const newer = await request(ctx, 'free@example.com');
    expect(older).not.toBe(newer);
    expect((await confirm(ctx, newer, 'owner-chosen-password-1')).statusCode).toBe(200);

    const stale = await confirm(ctx, older, 'attacker-chosen-password-2');
    expect(stale.statusCode).toBe(400);
    expect(stale.json().error.code).toBe('INVALID_TOKEN');
    expect(await countRows(ctx, 'password_reset_tokens', 'used_at is null')).toBe(0);

    const login = (password: string) => send(ctx, 'POST', '/api/auth/login', undefined, { email: 'free@example.com', password });
    expect((await login('owner-chosen-password-1')).statusCode).toBe(200);
    expect((await login('attacker-chosen-password-2')).statusCode).toBe(401);
  });

  it('does not touch other people\'s links', async () => {
    const ctx = await setup();
    const mine = await request(ctx, 'free@example.com');
    const theirs = await request(ctx, 'premium@example.com');
    expect((await confirm(ctx, mine, 'owner-chosen-password-1')).statusCode).toBe(200);
    expect((await confirm(ctx, theirs, 'premium-chosen-password-3')).statusCode).toBe(200);
  });

  it('a password change from inside the account also cancels links that are still outstanding', async () => {
    const ctx = await setup();
    const link = await request(ctx, 'free@example.com');
    const change = await send(ctx, 'POST', '/api/me/password', ctx.cookies.free, { currentPassword: PASSWORD, newPassword: 'changed-inside-account-1' });
    expect(change.statusCode).toBe(200);
    const res = await confirm(ctx, link, 'attacker-chosen-password-2');
    expect(res.statusCode).toBe(400);
    expect((await send(ctx, 'POST', '/api/auth/login', undefined, { email: 'free@example.com', password: 'changed-inside-account-1' })).statusCode).toBe(200);
  });
});

// ------------------------------------------------------------------------------------------------ staff rank on chat deletion
describe('deleting chat messages respects the moderation rank rule', () => {
  const setupChat = async () => {
    const ctx = await setup({ CHAT_WRITES_PER_MINUTE: '10000' });
    const room = (await send(ctx, 'POST', '/api/staff/rooms', ctx.cookies.admin, { name: 'Rank room', slug: 'rank-room', description: 'd', category: 'general_discussion' })).json().room as { slug: string };
    const mod2 = await seedUser(ctx.db, 'moderator', 'moderator2@example.com');
    const admin2 = await seedUser(ctx.db, 'admin', 'admin2@example.com');
    const cookies = { mod2: await loginCookie(ctx.app, mod2.email), admin2: await loginCookie(ctx.app, admin2.email) };
    const say = async (cookie: string) => (await send(ctx, 'POST', `/api/rooms/${room.slug}/messages`, cookie, { body: 'hello from staff' })).json().message as { id: string };
    const del = (id: string, cookie: string) => send(ctx, 'DELETE', `/api/rooms/${room.slug}/messages/${id}`, cookie);
    const intact = async (id: string) => (await row<{ deleted_at: Date | null }>(ctx, 'select deleted_at from room_messages where id = $1', [id]))[0]!.deleted_at === null;
    return { ctx, cookies, say, del, intact };
  };

  it('a moderator cannot delete an administrator\'s or another moderator\'s message', async () => {
    const { ctx, cookies, say, del, intact } = await setupChat();
    const adminMsg = await say(ctx.cookies.admin);
    const modMsg = await say(cookies.mod2);
    for (const m of [adminMsg, modMsg]) {
      const res = await del(m.id, ctx.cookies.moderator);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
      expect(await intact(m.id)).toBe(true);
    }
    expect(await countRows(ctx, 'audit_log', "action = 'message.deleted'")).toBe(0);
  });

  it('an administrator cannot delete another administrator\'s message, but can delete a moderator\'s and a member\'s', async () => {
    const { ctx, cookies, say, del, intact } = await setupChat();
    const otherAdmin = await say(cookies.admin2);
    expect((await del(otherAdmin.id, ctx.cookies.admin)).statusCode).toBe(403);
    expect(await intact(otherAdmin.id)).toBe(true);

    for (const cookie of [ctx.cookies.moderator, ctx.cookies.free]) {
      const m = await say(cookie);
      expect((await del(m.id, ctx.cookies.admin)).statusCode).toBe(200);
      expect(await intact(m.id)).toBe(false);
    }
    expect(await countRows(ctx, 'audit_log', "action = 'message.deleted'")).toBe(2);
  });

  it('a moderator can still delete a member\'s message, and anyone can delete their own', async () => {
    const { ctx, say, del, intact } = await setupChat();
    const member = await say(ctx.cookies.free);
    expect((await del(member.id, ctx.cookies.moderator)).statusCode).toBe(200);
    expect(await intact(member.id)).toBe(false);
    for (const cookie of [ctx.cookies.admin, ctx.cookies.moderator]) {
      const own = await say(cookie);
      expect((await del(own.id, cookie)).statusCode).toBe(200);
    }
  });
});

// ------------------------------------------------------------------------------------------------ webhook probing cannot flood the audit trail
describe('rejected webhooks', () => {
  const bad = (ctx: Ctx) => ctx.app.inject({ method: 'POST', url: '/api/webhooks/payments/mock', payload: Buffer.from('{}'), headers: { 'content-type': 'application/json', 'x-mock-signature': 'deadbeef' } });

  it('are all refused (401) but leave one audit row per provider per minute, not one per attempt', async () => {
    const ctx = await setup();
    for (let i = 0; i < 12; i++) expect((await bad(ctx)).statusCode).toBe(401);
    expect(await countRows(ctx, 'audit_log', "action = 'webhook.rejected'")).toBe(1);

    ctx.clock.advanceMs(61_000);
    expect((await bad(ctx)).statusCode).toBe(401);
    expect(await countRows(ctx, 'audit_log', "action = 'webhook.rejected'")).toBe(2);
  });

  it('never apply anything, however many are sent', async () => {
    const ctx = await setup();
    for (let i = 0; i < 5; i++) await bad(ctx);
    expect(await countRows(ctx, 'payment_events')).toBe(0);
  });
});
