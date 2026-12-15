import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { get, loginCookie, makeApp, seedUser, send, setup } from './helpers.js';

/** Prompt 6E: what has to be true for the application to run as one deployed service. */

function webRoot() {
  const dir = mkdtempSync(join(tmpdir(), '4hub-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><title>4HUB</title></head><body><div id="root"></div><script type="module" src="/assets/app.abc123.js"></script></body></html>');
  writeFileSync(join(dir, 'assets', 'app.abc123.js'), 'console.log("app");');
  writeFileSync(join(dir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  return dir;
}

describe('serving the built web app from the API (WEB_DIST_DIR)', () => {
  it('is off unless configured: the API answers unknown paths with its JSON 404', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('serves the app shell, hashed assets with long caching, and the shell for client-side routes', async () => {
    const { app } = await makeApp({ WEB_DIST_DIR: webRoot() });

    const root = await app.inject({ method: 'GET', url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.headers['content-type']).toMatch(/text\/html/);
    expect(root.headers['cache-control']).toBe('no-cache'); // a new deploy must be picked up straight away
    expect(root.body).toContain('<div id="root">');
    expect(root.headers['content-security-policy']).toContain("script-src 'self'"); // the same helmet policy as the API
    expect(root.headers['x-content-type-options']).toBe('nosniff');

    const asset = await app.inject({ method: 'GET', url: '/assets/app.abc123.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toMatch(/javascript/);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable'); // the file name carries its hash
    expect((await app.inject({ method: 'GET', url: '/favicon.svg' })).headers['cache-control']).toBe('no-cache');

    for (const url of ['/signals/3f2a', '/reset-password?token=abc', '/admin/analytics?tab=revenue']) {
      const deep = await app.inject({ method: 'GET', url });
      expect(deep.statusCode, url).toBe(200);
      expect(deep.body, url).toContain('<div id="root">');
    }
  });

  it('never answers a missing file or an unknown API path with HTML', async () => {
    const { app } = await makeApp({ WEB_DIST_DIR: webRoot() });
    for (const url of ['/assets/missing.js', '/nothing.css', '/api/nope', '/api', '/api/signals/x/y/z/not-a-route']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json().error.code, url).toBe('NOT_FOUND');
    }
    expect((await app.inject({ method: 'POST', url: '/somewhere' })).statusCode).toBe(404);
  });

  it('cannot be used to read files outside the web folder', async () => {
    const { app } = await makeApp({ WEB_DIST_DIR: webRoot() });
    for (const url of ['/../../../../etc/passwd', '/..%2f..%2f..%2fetc%2fpasswd', '/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2f..%2fetc%2fpasswd', '/assets/../../../etc/passwd', '/%00', '/assets/%00.js']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.body, url).not.toMatch(/root:|daemon:/);
      expect(res.statusCode, url).toBeLessThan(500);
    }
  });

  it('leaves the API exactly as it was: health, authentication and the browser origin check still apply', async () => {
    const { app } = await makeApp({ WEB_DIST_DIR: webRoot() });
    expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({ status: 'ok' });
    expect((await app.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401);
    const foreign = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'https://evil.example' }, payload: { email: 'a@b.co', password: 'whatever-long-password' } });
    expect(foreign.statusCode).toBe(403);
  });

  it('costs no database work and no API rate-limit budget per file, so a page load can never lock a visitor (or an office) out', async () => {
    const ctx = await setup({ WEB_DIST_DIR: webRoot() });
    const spy = vi.spyOn(ctx.db, 'query');
    for (let i = 0; i < 400; i++) {
      const res = await ctx.app.inject({ method: 'GET', url: '/assets/app.abc123.js', headers: { cookie: ctx.cookies.free }, remoteAddress: '10.0.0.9' });
      expect(res.statusCode).toBe(200); // 400 > the 300 per minute an API client gets
    }
    expect(spy).not.toHaveBeenCalled(); // the session cookie was never looked up
    const api = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: { cookie: ctx.cookies.free } });
    expect(api.statusCode).toBe(200); // and the API budget is untouched
  });

  it('still hands a suspended member the app (which shows the suspension screen) instead of a JSON refusal', async () => {
    const ctx = await setup({ WEB_DIST_DIR: webRoot() });
    const target = await seedUser(ctx.db, 'free', 'suspended@example.com');
    const cookie = await loginCookie(ctx.app, target.email);
    expect((await send(ctx, 'POST', `/api/admin/users/${target.id}/restrictions`, ctx.cookies.admin, { type: 'suspended', reason: 'Testing the shell' })).statusCode).toBeLessThan(300);
    expect((await get(ctx, '/api/me', cookie)).statusCode).toBe(403); // the API refuses...
    const shell = await get(ctx, '/dashboard', cookie);
    expect(shell.statusCode).toBe(200); // ...the page still loads
    expect(shell.body).toContain('<div id="root">');
  });

  it('refuses to start when the folder is not a built web app', async () => {
    await expect(makeApp({ WEB_DIST_DIR: mkdtempSync(join(tmpdir(), '4hub-empty-')) })).rejects.toThrow(/index\.html/);
  });
});

describe('health check', () => {
  it('reports ok while the database answers', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('reports 503 when the database does not answer, without leaking why', async () => {
    const { app, db } = await makeApp();
    vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.1.2.3:5432 password=hunter2'));
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unavailable' });
    expect(res.body).not.toMatch(/ECONNREFUSED|hunter2|10\.1\.2\.3/);
  });
});

describe('production configuration fails fast on the mistakes that would break a live site', () => {
  const good = {
    NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db.internal:5432/app', PAYMENT_PROVIDERS: 'card', PAYSTACK_SECRET_KEY: 'sk_live_placeholder',
    WEB_ORIGIN: 'https://app.example.com', WEB_PUBLIC_URL: 'https://app.example.com', API_PUBLIC_URL: 'https://app.example.com',
  };

  it('accepts a complete production configuration', () => {
    expect(loadConfig(good).WEB_ORIGIN).toBe('https://app.example.com');
  });

  it.each([
    ['WEB_ORIGIN', 'http://app.example.com', /WEB_ORIGIN: must be an https/],
    ['WEB_PUBLIC_URL', 'http://app.example.com', /WEB_PUBLIC_URL: must be an https/],
    ['API_PUBLIC_URL', 'http://api.example.com', /API_PUBLIC_URL: must be an https/],
    ['WEB_ORIGIN', 'https://localhost', /WEB_ORIGIN: must be the public address/],
    ['API_PUBLIC_URL', 'https://127.0.0.1:4000', /API_PUBLIC_URL: must be the public address/],
    ['PAYMENT_PROVIDERS', 'mock', /sandbox provider/],
  ])('refuses %s = %s', (key, value, message) => {
    expect(() => loadConfig({ ...good, [key]: value })).toThrow(message);
  });

  it('refuses the development defaults when nothing was set', () => {
    const { WEB_ORIGIN: _o, WEB_PUBLIC_URL: _w, API_PUBLIC_URL: _a, ...rest } = good; // eslint-disable-line @typescript-eslint/no-unused-vars
    expect(() => loadConfig(rest)).toThrow(/WEB_ORIGIN: must be an https/);
  });

  it('leaves development and tests alone (http and localhost are fine there)', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://x', PAYMENT_PROVIDERS: 'mock' }).WEB_ORIGIN).toBe('http://localhost:5173');
  });

  it('treats an empty WEB_DIST_DIR as "not set"', () => {
    expect(loadConfig({ ...good, WEB_DIST_DIR: '  ' }).WEB_DIST_DIR).toBeUndefined();
    expect(loadConfig({ ...good, WEB_DIST_DIR: 'apps/web/dist' }).WEB_DIST_DIR).toBe('apps/web/dist');
  });
});

describe('.env.example documents every setting the server reads', () => {
  it('lists each variable of the configuration schema', () => {
    const schema = readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
    const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    const keys = [...schema.matchAll(/^\s+([A-Z][A-Z0-9_]+):\s*z\./gm)].map((m) => m[1]!);
    const documented = new Set([...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]!));
    expect(keys.length).toBeGreaterThan(35);
    expect(keys.filter((k) => !documented.has(k))).toEqual([]);
  });

  it('contains no real-looking secret', () => {
    const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    expect(example).not.toMatch(/sk_(live|test)_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{12,}|-----BEGIN/);
    for (const line of example.split('\n').filter((l) => /^(PAYSTACK_SECRET_KEY|MPESA_(CONSUMER_KEY|CONSUMER_SECRET|SHORTCODE|PASSKEY|CALLBACK_TOKEN)|ADMIN_PASSWORD)=/.test(l))) expect(line.split('=')[1], line).toBe('');
  });
});
