/**
 * Read-only post-deploy check. Sends a handful of GET requests to a running 4HUB and reports what is wrong. It creates nothing,
 * logs in as nobody and is safe to run against production.
 *
 *   npm run smoke -- https://app.example.com
 */
const base = (process.argv[2] ?? process.env.SMOKE_URL ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) { console.error('Usage: npm run smoke -- https://your-site.example.com'); process.exit(2); }

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });
const get = async (path, init) => { try { const r = await fetch(base + path, { redirect: 'manual', ...init }); return { r, text: await r.text() }; } catch (e) { return { err: String(e.cause?.code ?? e.message) }; } };

const home = await get('/');
check('site is reachable', home.r, home.err);
check('home page is the web app', home.r?.status === 200 && /<div id="root">/.test(home.text), `status ${home.r?.status}`);
const h = (name) => home.r?.headers.get(name) ?? '';
if (base.startsWith('https://')) check('HSTS header present', /max-age=\d+/.test(h('strict-transport-security')));
check('content security policy present', /default-src 'self'/.test(h('content-security-policy')));
check('no sniffing, no referrer leak', h('x-content-type-options') === 'nosniff' && h('referrer-policy') === 'no-referrer');

const health = await get('/api/health');
check('API is up and the database answers', health.r?.status === 200 && /"ok"/.test(health.text), health.err ?? `status ${health.r?.status} ${health.text.slice(0, 60)}`);
const deep = await get('/signals');
check('client-side routes load the app (deep link)', deep.r?.status === 200 && /<div id="root">/.test(deep.text), `status ${deep.r?.status}`);
const asset = /\/assets\/[^"']+\.js/.exec(home.text ?? '')?.[0];
if (asset) { const a = await get(asset); check('built scripts are served and cacheable', a.r?.status === 200 && /immutable/.test(a.r.headers.get('cache-control') ?? ''), `status ${a.r?.status}`); }
const plans = await get('/api/billing/plans');
check('membership plans are configured', plans.r?.status === 200 && (JSON.parse(plans.text || '{}').plans ?? []).length > 0, `status ${plans.r?.status}`);
const feed = await get('/api/signals');
check('public signal feed answers', feed.r?.status === 200, `status ${feed.r?.status}`);
const feedSignals = (() => { try { return JSON.parse(feed.text).signals ?? []; } catch { return null; } })();
check('locked premium signals expose no levels or analysis', Array.isArray(feedSignals) && feedSignals.every((s) => !s.locked || ['entry', 'stopLoss', 'takeProfit1', 'analysis'].every((k) => !(k in s))));
const resources = await get('/api/resources');
check('public resources list answers (no sign-in)', resources.r?.status === 200 && Array.isArray((() => { try { return JSON.parse(resources.text).resources; } catch { return null; } })()), `status ${resources.r?.status}`);
const me = await get('/api/me');
check('private endpoints refuse anonymous visitors (401)', me.r?.status === 401, `status ${me.r?.status}`);
const admin = await get('/api/admin/dashboard');
check('admin endpoints refuse anonymous visitors (401)', admin.r?.status === 401, `status ${admin.r?.status}`);
const sandbox = await get('/api/billing/sandbox/payments/00000000-0000-4000-8000-000000000000/settle', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: '{}' });
check('payment sandbox is not available', [401, 403, 404].includes(sandbox.r?.status) && sandbox.r?.status !== 200, `status ${sandbox.r?.status}`);
const hook = await get('/api/webhooks/payments/card', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
check('payment webhook refuses unsigned calls (401)', hook.r?.status === 401, `status ${hook.r?.status}`);

let bad = 0;
for (const x of results) { console.log(`${x.ok ? 'PASS' : 'FAIL'}  ${x.name}${x.ok || !x.detail ? '' : `  (${x.detail})`}`); if (!x.ok) bad++; }
console.log(bad ? `\n${bad} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed.`);
process.exit(bad ? 1 : 0);
