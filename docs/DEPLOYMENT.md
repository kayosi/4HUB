# Deploying 4HUB

This guide takes the application from this repository to a live website. It recommends one hosting service (Render), explains why, and gives every step. Every command below was run against a clean copy of this repository while writing it. The hosting dashboards themselves were **not** exercised (no account was used), so menu names may differ slightly from what you see.

> **Read section 7 first.** A few things are not built or need your own decisions (email delivery, legal review, live payment accounts). They decide whether you should open the site to the public, not whether the software runs.

## 1. What you are deploying

One Node.js service plus one PostgreSQL database plus one small disk:

```
 Browser ──https──►  4HUB service (Node)  ──►  PostgreSQL
                     ├─ /api/*   the API
                     ├─ /*       the website (apps/web/dist), served by the same service
                     └─ disk     private uploads (signal charts, marketplace files)
```

* The website calls a relative `/api`, so the website and the API must share **one origin**. The API serves the built website when `WEB_DIST_DIR` is set, so one service does both. You do not need a separate static host, CDN rule or reverse-proxy path.
* Uploaded files (premium charts and the downloadable marketplace products) live on disk, not in the database. They need a **persistent disk** and their own backup (section 5).
* The chat hub, rate limiters and report cache live in the memory of the process. Run **exactly one instance**. Do not turn on horizontal scaling.

## 2. Recommended host: Render (Frankfurt region)

| Need | Why Render fits |
|---|---|
| Managed PostgreSQL with backups | A database you do not have to administer or patch yourself, which matters for a payments application. |
| Persistent disk | Required for uploaded files. A service with a disk runs as a single instance, which is what this application needs anyway. |
| One service, one origin | A plain Node web service. No special platform features are used. |
| Predictable price | Fixed monthly prices, no usage surprises. As of late 2026 the smallest paid web service, smallest paid database and a small disk come to roughly USD 15–20 per month. **Check render.com/pricing before you commit.** |
| Safe migrations | A "pre-deploy command" runs `npm run migrate` before each new version starts, and Render uses `/api/health` to decide whether the new version is up. |

**Honest trade-offs**

* **No African region.** Render's nearest region to Kenya is Frankfurt (Europe). Pages and API calls will take longer than from a server in Nairobi or Johannesburg. Measure it from a Kenyan connection (`ping`, or the browser network tab) before committing, and decide whether that is acceptable. Payment confirmations and chat are not latency-critical; page loads are noticeably slower on poor mobile networks.
* **Deploys cause a short outage** (seconds to a couple of minutes) because a service with a disk cannot run two copies at once. Deploy at quiet hours.
* **Not the cheapest.** A VPS is cheaper but you then own security updates, TLS, backups and monitoring.

**Alternatives considered**

| Option | Verdict |
|---|---|
| Fly.io (has a Johannesburg region) | Closer to Kenya, but (at the time of writing) there is no managed PostgreSQL in Johannesburg, so you would run the database yourself on a volume or accept a cross-continent database round trip on every query. Not recommended for a payments application unless you have operations experience. |
| Railway | Easy, but PostgreSQL is a template you maintain yourself, and there is no African region. Reasonable for a pilot. |
| A VPS (Hetzner, Contabo, etc.) with Docker/Coolify and Caddy | Cheapest and most control. You must handle patching, firewall, TLS, database backups and monitoring. Choose this only if someone on your team has done it before. Follow section 8. |
| Vercel / Netlify / Cloudflare Pages | **Unsuitable.** They host static sites and short functions; this API needs long-lived connections (live chat), a persistent disk and a database. |
| Heroku / DigitalOcean App Platform | **Unsuitable as-is.** Their file systems are wiped on every deploy, which would delete uploaded files. (That would need object-storage code that does not exist yet.) |

## 3. Accounts and decisions before you start

1. **GitHub**: this repository (Render deploys from it).
2. **Render** account (paid plan needed for the disk).
3. **A domain name** you control (strongly recommended; cookies and payment callbacks should use your own address).
4. **Paystack** account for card payments: business verification and activation for KES are done on their side and can take days. Start with **test keys**.
5. **Safaricom Daraja** account for M-Pesa (STK Push): sandbox is immediate; **production access requires Safaricom's go-live approval**, which takes time. Start with the sandbox.
6. Decide what to do about **password-reset email** (section 7). Without it, members who forget their password cannot recover their account.

## 4. Step by step on Render

### 4.1 Create the database

1. Render dashboard → **New → PostgreSQL**. Region **Frankfurt**. Choose a **paid** plan (free databases expire and have no backups).
2. When it is ready, copy the **Internal Database URL**. It is used only by your service, never by a browser.

### 4.2 Create the web service

Render → **New → Web Service** → connect this GitHub repository, branch `main`, same region (**Frankfurt**).

| Setting | Value |
|---|---|
| Runtime | Node |
| Instance type | Starter or larger (a disk requires a paid instance) |
| Build Command | `npm ci --include=dev && npm run build` |
| Pre-Deploy Command | `npm run migrate` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Disk | Name `uploads`, mount path `/var/data`, size 5 GB to start |
| Auto-Deploy | On (or "after CI passes", see `.github/workflows/ci.yml`) |

> **Why `--include=dev`:** you will set `NODE_ENV=production`, and on most platforms that makes `npm ci` skip the development tools (TypeScript, Vite) that the build needs. The build then fails with *"Cannot find type definition file for 'node'"*. This was reproduced while writing this guide.

### 4.3 Environment variables

Set these under **Environment**. Use your real address in place of `app.example.com` (at first, the `https://….onrender.com` address Render gives you; section 4.7 covers the custom domain).

| Variable | Value | Notes |
|---|---|---|
| `NODE_VERSION` | `22` | Node 20 or newer is required. |
| `NODE_ENV` | `production` | Enables Secure cookies and refuses unsafe settings. |
| `DATABASE_URL` | *Internal Database URL* | From 4.1. |
| `WEB_ORIGIN` | `https://app.example.com` | The address people type. **Must be exactly the address the browser uses**, or every sign-in fails with 403. |
| `WEB_PUBLIC_URL` | `https://app.example.com` | Same value. |
| `API_PUBLIC_URL` | `https://app.example.com` | Same value. Payment providers call back here. |
| `WEB_DIST_DIR` | `apps/web/dist` | Makes the service also serve the website. |
| `UPLOAD_DIR` | `/var/data/uploads` | Must be on the disk. If it points elsewhere, uploads vanish on every deploy. |
| `PAYMENT_PROVIDERS` | `card` or `mpesa` or `card,mpesa` | Never `mock` (the server refuses to start). |
| `PAYSTACK_SECRET_KEY` | your key | Test key first. Mark as secret. |
| `MPESA_*` | see 4.6 | Only if `mpesa` is enabled. |

`PORT` is provided by Render. `HOST` defaults to `0.0.0.0`. The server **refuses to start**, with a clear message, if the three URLs are not `https://` public addresses, if a listed payment provider is missing its credentials, or if `mock` is listed. All other settings have safe defaults; the full list is in `.env.example` (a test keeps it complete).

### 4.4 First deploy and first administrator

1. Save. Render builds, runs the migration, starts the service and waits for `/api/health`. Watch the logs. Success looks like `API listening`.
2. Check it from your own computer: `npm run smoke -- https://your-service.onrender.com` (needs Node and this repository). It sends read-only requests and prints PASS/FAIL for 14 checks.
3. Create the owner account. In the service's **Shell** tab run:

   ```bash
   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-unique-password' npm run seed:admin
   ```
   Typing it inline keeps the password out of the saved environment. Then sign in at `/login`. The command does nothing if that email already exists.
4. Sign in and review **Admin → Plans** (prices in KES) before opening the site.

### 4.5 Paystack (cards)

1. Paystack dashboard → **Settings → API Keys & Webhooks**.
2. Set the webhook URL to `https://app.example.com/api/webhooks/payments/card`.
3. Make a test payment with a Paystack test card. Confirm the member becomes premium. (The site never trusts the browser's "success": it only upgrades after Paystack's signed webhook **and** a server-side verification call.)
4. When ready, replace `PAYSTACK_SECRET_KEY` with the live key and the webhook with the live one. Test with a small real payment, then refund it from **Admin → Billing**.

### 4.6 M-Pesa (Daraja)

Variables: `MPESA_ENV` (`sandbox` or `production`), `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, and `MPESA_CALLBACK_TOKEN` (at least 16 random characters you invent; it is the only secret protecting the callback, because Safaricom does not sign callbacks). Generate one with `openssl rand -hex 24`.

The callback URL is built by the application from `API_PUBLIC_URL` (`…/api/webhooks/payments/mpesa?token=…`) and sent with each payment request, so there is nothing to register on the callback side. Test in the Daraja sandbox first. **Production access needs Safaricom's approval of your shortcode**; plan for that lead time.

### 4.7 Custom domain

Render → service → **Settings → Custom Domains**, add your domain, create the DNS record Render shows, wait for the certificate. Then change `WEB_ORIGIN`, `WEB_PUBLIC_URL` and `API_PUBLIC_URL` to the new address, update the Paystack webhook, and redeploy. Check again with `npm run smoke`.

## 5. Backups and recovery

There are **two** things to protect, and they are separate:

1. **The database** (accounts, payments, subscriptions, licences, messages, audit trail). Use a paid Render database plan with automated backups, and confirm in its dashboard how long they are kept and whether point-in-time recovery is included on your plan. Also keep your own copy: monthly (and before any risky change) run `pg_dump "$DATABASE_URL" -Fc -f 4hub-$(date +%F).dump` from a machine with PostgreSQL tools using the database's **External** URL, and store it somewhere other than Render.
2. **The disk** (`/var/data`: signal chart images and every marketplace file members have paid for). It is **not** in the database backup. Use Render's disk snapshots, and additionally keep an off-platform copy of the marketplace files (you also keep the originals you uploaded). Without them, buyers of a deleted file cannot download it.

**Restore practice.** Before launch, do one rehearsal: restore a dump into a scratch database (`createdb scratch && pg_restore -d scratch 4hub.dump`), point a local copy at it, run `npm run migrate`, and sign in. A backup that has never been restored is a hope, not a backup.

**Migrations are forward-only.** To return to an older schema, restore a backup taken before that deploy. Take one before any deploy that includes a new file in `apps/api/migrations/`. Migration `014_performance_indexes.sql` builds indexes; on a database with hundreds of thousands of chat messages it briefly blocks writes while it runs, so deploy it at a quiet hour.

### Upgrading an existing site
When a release adds a file to `apps/api/migrations/` (the Resources release adds `015_resources_and_training.sql`), the new tables must exist before the new code runs. With a Pre-Deploy Command set (paid instances) this happens automatically. On a free instance there is no Pre-Deploy Command: run `DATABASE_URL=<External Database URL>?sslmode=require npm run migrate` from your own computer, then deploy.

## 6. Running it

* **Update**: push to `main`. Render builds, migrates, replaces the service. Roll back by redeploying the previous commit from the dashboard (schema changes are not undone, see above).
* **Logs**: Render → Logs. Errors have `"level":50`. Request logs never contain cookies, passwords, payment-callback tokens or reset links.
* **Uptime**: point a free uptime monitor (for example UptimeRobot or Better Stack) at `/api/health`. It returns `503` when the database is unreachable.
* **Money checks**: **Admin → Billing** and **Analytics → Revenue** show verified payments. Payments that stay "pending" usually mean the provider could not reach the webhook (check the webhook URL and `API_PUBLIC_URL`); a member can open the payment from **Billing → Check status**, and the server then re-checks with the provider.
* **Secrets**: rotate `PAYSTACK_SECRET_KEY` and `MPESA_CALLBACK_TOKEN` by changing the variable and the provider setting together. Never put them in the repository or in screenshots.
* **Do not scale out.** One instance only (section 1).

## 7. Known limitations and what still needs you

These are real and were found by testing, not hypothetical.

1. **Password-reset emails are not sent.** Email delivery was never built: in production the server accepts the request, then logs "no mailer is configured". Members who forget their password **cannot recover the account**, and there is no administrator tool to set a password. Before a public launch, either add an email provider (the code has a single place for it: `apps/api/src/lib/mailer.ts`) or accept a manual recovery procedure.
2. **Real payment credentials are untested.** The Paystack and M-Pesa adapters are covered by contract tests against recorded request shapes and by a sandbox provider, but have not made a live call. Run the sandbox and a small live payment before launch (4.5, 4.6).
3. **No email or push notifications.** Notifications are in-app only.
4. **Registration reveals whether an email is already registered**, and login throttling is per IP address, not per account.
5. **Expired sessions and reset tokens are not purged** (they are small rows; clean them occasionally or add a scheduled job later).
6. **Single instance, files on local disk.** Scaling out or moving uploads to object storage (for example an S3-compatible bucket) requires development work.
7. **Buttons are 36 px tall on phones** (the design guideline is 44 px), and a few "access denied / not found" screens have no page heading. Both are cosmetic.
8. **The member dashboard still shows a placeholder** ("Content and community features will appear here as they launch").
9. **Legal and compliance are yours.** Terms of service, privacy policy, trading-risk disclosures, cookie notice, and registration under the Kenya Data Protection Act (the Office of the Data Protection Commissioner) need review by a qualified person. Selling signals or "premium trading content" may carry financial-regulation obligations in your jurisdiction (for example the Capital Markets Authority), so take advice. This software provides risk disclosures in the track record but is not legal advice.
10. **Training requests are not announced.** When someone asks to be trained, nothing is emailed to you (there is no email delivery) and there is no badge on the admin dashboard. Open **Admin → Resources and training → Training requests** regularly; the page shows how many are waiting.
11. **Visitors' browsers contact YouTube** (preview pictures, and the player only after play is pressed). Say so in your privacy policy.
12. **Monitoring is basic.** There is a health endpoint and logs; there is no error tracker, metrics or paging.

## 8. Any other host (VPS, Railway, Fly.io, your own server)

Requirements: Node 20+ (22 recommended), PostgreSQL 13+, a persistent folder for uploads, HTTPS in front.

```bash
git clone https://github.com/kayosi/4HUB.git && cd 4HUB
npm ci --include=dev
npm run build
export NODE_ENV=production DATABASE_URL=postgres://… WEB_ORIGIN=https://… WEB_PUBLIC_URL=https://… API_PUBLIC_URL=https://… \
       WEB_DIST_DIR=apps/web/dist UPLOAD_DIR=/srv/4hub/uploads PAYMENT_PROVIDERS=card PAYSTACK_SECRET_KEY=…
npm run migrate        # needs only DATABASE_URL
npm start              # listens on PORT (default 4000)
npm run smoke -- https://your-domain
```

In front of it put a TLS reverse proxy (for example Caddy: `your-domain { reverse_proxy 127.0.0.1:4000 }`). Requirements for the proxy: forward `X-Forwarded-For`/`X-Forwarded-Proto` (the server trusts them in production), **do not buffer** responses of `/api/rooms/*/stream` (live chat), and allow idle connections longer than 60 seconds. Run the process under a supervisor (systemd or Docker with a restart policy) and open only ports 80/443 to the internet; keep PostgreSQL private.

## 9. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Build fails: *Cannot find type definition file for 'node'* | The build ran without development packages. Use `npm ci --include=dev` (4.2). |
| Service exits at start: *Invalid environment configuration: WEB_ORIGIN must be an https address…* | A URL variable is missing, uses `http://`, or is `localhost`. Fix the variable named in the message. |
| Every sign-in or save fails with `403 INVALID_ORIGIN` | `WEB_ORIGIN` is not exactly the address in the browser bar (check `www.`, `https`, trailing path). |
| Health check fails / `503` | The database is unreachable or `DATABASE_URL` is wrong. The log has the reason. |
| Uploaded charts or product files disappear after a deploy | `UPLOAD_DIR` is not inside the mounted disk, or no disk is attached. |
| Payments stay "pending" | The provider cannot call `https://<domain>/api/webhooks/payments/<card\|mpesa>`: wrong webhook URL, wrong `API_PUBLIC_URL`, or (M-Pesa) wrong `MPESA_CALLBACK_TOKEN`. |
| Live chat does not update | A proxy is buffering or closing idle connections on `/api/rooms/*/stream` (section 8). |
| "Pre-deploy command failed" | `npm run migrate` could not reach the database or a migration failed. The log shows the SQL error; the database is unchanged because each migration runs in a transaction. |
