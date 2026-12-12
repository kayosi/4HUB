/**
 * Read-only API benchmark. Runs the real application (in-process, via inject) against a REAL PostgreSQL database that already holds
 * data, and reports per endpoint: median / p95 latency, database round trips and response size.
 *
 *   DATABASE_URL=postgres://... npx tsx scripts/perf-benchmark.ts [--out results.json]
 *   Options (environment): BENCH_RUNS (default 25), BENCH_ONLY=<regex on endpoint name>, BENCH_DB_LATENCY_MS=<simulated network round trip>
 *
 * It only issues GET requests. Authenticated cases need session cookies whose RAW token is `bench-admin`, `bench-free` and
 * `bench-premium` (the database stores their SHA-256). Point it at a scratch database, never at production.
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import './env.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/index.js';
import { buildApp } from '../src/app.js';

const RUNS = Number(process.env.BENCH_RUNS ?? 25);
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : undefined;

const db = createPool(process.env.DATABASE_URL!);
let queries = 0;
// Every statement, from the pool or from a transaction client, goes through Client.prototype.query: count there for exact round trips.
/* eslint-disable @typescript-eslint/no-explicit-any */
const clientQuery = (pg.Client.prototype as any).query;
// BENCH_DB_LATENCY_MS simulates a database on another machine: every statement waits that long first, so sequential round trips cost what they would on a network.
const latency = Number(process.env.BENCH_DB_LATENCY_MS ?? 0);
(pg.Client.prototype as any).query = function (this: unknown, ...a: unknown[]) {
  queries++;
  if (!latency) return clientQuery.apply(this, a);
  if (typeof a[a.length - 1] === 'function') { setTimeout(() => clientQuery.apply(this, a), latency); return undefined; } // pool.query() uses the callback form
  return new Promise((r) => setTimeout(r, latency)).then(() => clientQuery.apply(this, a));
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const config = loadConfig({ DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: 'test', LOG_LEVEL: 'silent', PAYMENT_PROVIDERS: 'mock', UPLOAD_DIR: '/tmp/4hub-bench-uploads' });
const app = await buildApp({ config, db });
await app.ready();

const one = async (sql: string) => (await db.query(sql)).rows[0] as Record<string, string>;
const premiumSignal = (await one("select id from signals where visibility = 'premium' order by created_at desc limit 1")).id;
const freeSignal = (await one("select id from signals where visibility = 'free' order by created_at desc limit 1")).id;
const someUser = (await one("select id from users where role = 'free' order by created_at limit 1")).id;

const cookie = { admin: '4hub_session=bench-admin', free: '4hub_session=bench-free', premium: '4hub_session=bench-premium' } as const;
type Who = 'visitor' | keyof typeof cookie;
const cases: Array<[string, Who, string]> = [
  ['health', 'visitor', '/api/health'],
  ['plans', 'visitor', '/api/billing/plans'],
  ['signal feed (visitor)', 'visitor', '/api/signals'],
  ['signal feed (free member)', 'free', '/api/signals'],
  ['signal feed filtered', 'free', '/api/signals?asset=XAUUSD&status=closed'],
  ['signal detail (free, premium locked)', 'free', `/api/signals/${premiumSignal}`],
  ['signal detail (free signal)', 'free', `/api/signals/${freeSignal}`],
  ['signal comments', 'free', `/api/signals/${freeSignal}/comments`],
  ['performance summary (public)', 'visitor', '/api/performance'],
  ['performance by signal (public)', 'visitor', '/api/performance/signals'],
  ['marketplace list', 'visitor', '/api/marketplace/products'],
  ['marketplace product', 'visitor', '/api/marketplace/products/product-1'],
  ['rooms list', 'free', '/api/rooms'],
  ['room messages', 'free', '/api/rooms/room-1/messages'],
  ['me', 'free', '/api/me'],
  ['bookmarks', 'free', '/api/me/bookmarks'],
  ['notifications', 'free', '/api/notifications'],
  ['unread count', 'free', '/api/notifications/unread-count'],
  ['subscription', 'free', '/api/billing/subscription'],
  ['payments', 'free', '/api/billing/payments'],
  ['admin dashboard', 'admin', '/api/admin/dashboard'],
  ['admin users search', 'admin', '/api/admin/users?q=user19'],
  ['admin user detail', 'admin', `/api/admin/users/${someUser}`],
  ['admin subscriptions', 'admin', '/api/admin/subscriptions'],
  ['admin purchases', 'admin', '/api/admin/marketplace/purchases'],
  ['admin audit log', 'admin', '/api/admin/audit-logs'],
  ['admin billing summary', 'admin', '/api/admin/billing/summary'],
  ['analytics users', 'admin', '/api/admin/analytics/users'],
  ['analytics revenue', 'admin', '/api/admin/analytics/revenue'],
  ['analytics signals', 'admin', '/api/admin/analytics/signals'],
  ['analytics marketplace', 'admin', '/api/admin/analytics/marketplace'],
  ['analytics community', 'admin', '/api/admin/analytics/community'],
];

const only = process.env.BENCH_ONLY ? new RegExp(process.env.BENCH_ONLY, 'i') : undefined; // e.g. BENCH_ONLY=analytics to run a subset
let ip = 0;
const hit = async (who: Who, url: string) => {
  ip++; // the global rate limiter is per IP; give every request its own so the benchmark measures work, not throttling
  queries = 0;
  const t0 = performance.now();
  const res = await app.inject({ method: 'GET', url, remoteAddress: `10.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}`, headers: who === 'visitor' ? {} : { cookie: cookie[who] } });
  return { ms: performance.now() - t0, status: res.statusCode, queries, bytes: Buffer.byteLength(res.body) };
};
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))]!;

const results: Array<Record<string, unknown>> = [];
for (const [name, who, url] of cases) {
  if (only && !only.test(name)) continue;
  for (let i = 0; i < 3; i++) await hit(who, url); // warm-up (plan cache, connections)
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await hit(who, url));
  const ms = runs.map((r) => r.ms);
  const last = runs[runs.length - 1]!;
  results.push({ name, who, status: last.status, queries: last.queries, kb: +(last.bytes / 1024).toFixed(1), median_ms: +pct(ms, 50).toFixed(1), p95_ms: +pct(ms, 95).toFixed(1) });
}
console.table(results);
if (out) writeFileSync(out, JSON.stringify(results, null, 2));
await app.close();
await db.end();
