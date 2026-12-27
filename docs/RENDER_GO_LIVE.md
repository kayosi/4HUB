# 4HUB: getting it running on Render

Follow the parts in order. Parts 1 to 4 put the site online. Parts 5 to 7 switch on AI and payments.
Prices were checked in December 2026 from third-party summaries; confirm them at render.com/pricing. Provider menu names may differ slightly: nothing here was run inside a Render, Safaricom, Paystack or Anthropic account.

## 0. The APIs and accounts you need

| Service | Used for | Needed | Key you get |
|---|---|---|---|
| GitHub | Render deploys from your repository | Yes | none |
| Render | Website, API, database, file disk | Yes | none |
| Anthropic API (platform.claude.com) | 4HUB AI | For AI | `ANTHROPIC_API_KEY` |
| Safaricom Daraja (developer.safaricom.co.ke) | M-Pesa STK push | For M-Pesa | consumer key and secret, shortcode, passkey |
| Paystack (paystack.com) | Card payments | For cards | secret key |
| YouTube | Course videos | No key | paste video links |
| TradingView widget | Charts | No key | none |
| Brevo (brevo.com) | Password-reset email | Yes, before real members | `BREVO_API_KEY` |
| MetaTrader 5 import | Automatic journal trades | **Not built yet** | none |

**Cost.** Smallest paid setup: web service about $7/month, PostgreSQL about $6/month, 5 GB disk about $1.25/month: roughly **$15/month**, plus Anthropic usage and payment fees.

**Free plan warning.** A free web service sleeps after 15 minutes, has no disk (uploaded files are lost) and no Shell. A free database is deleted after 30 days plus a short grace period. Use it only to try things, never for real members or payments.

## 1. Put the code on GitHub

From your local clone, copy in the delivered files, then:

```bash
git rm --ignore-unmatch apps/web/public/logo-mark.svg   # removed: the new logo replaces it
git status                                              # review; .env must not be listed
git add -A
git commit -m "your message"
git push origin main
```

Your repository is public. Never commit keys.

## 2. Create the database

1. Render dashboard → **New → PostgreSQL**.
2. Name `4hub-db`, region **Frankfurt**, a paid plan.
3. When it is ready, copy the **Internal Database URL**.

## 3. Create the web service

**New → Web Service** → connect the repository → branch `main`, region **Frankfurt** (same as the database).

| Setting | Value |
|---|---|
| Runtime | Node |
| Instance | Starter or larger |
| Build Command | `npm ci --include=dev && npm run build` |
| Pre-Deploy Command | `npm run migrate` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Disk (under Advanced) | mount path `/var/data`, 5 GB |
| Instances | **1 only** (chat and rate limits live in memory) |

### Environment variables for the first deploy

Replace `https://YOUR-SERVICE.onrender.com` with your address, with no slash at the end.

```
NODE_VERSION=22
NODE_ENV=production
DATABASE_URL=<Internal Database URL>
WEB_ORIGIN=https://YOUR-SERVICE.onrender.com
WEB_PUBLIC_URL=https://YOUR-SERVICE.onrender.com
API_PUBLIC_URL=https://YOUR-SERVICE.onrender.com
WEB_DIST_DIR=apps/web/dist
UPLOAD_DIR=/var/data/uploads
PAYMENT_PROVIDERS=
```

Leave `PAYMENT_PROVIDERS` empty until Part 6 or 7. Do not set `PORT`. Never use `mock` in production.

Click **Create**. The logs should show the migrations applied, then `API listening`.
If Render gave you a different address than you typed, fix the three URL variables and redeploy.

## 4. Create your administrator

In the service, open **Shell**:

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-unique-password' npm run seed:admin
```

Sign in at `/login`. Keep this password safe.

### Password-reset email (Brevo)

1. Create a free account at brevo.com (the free plan allows 300 emails a day). Complete any account checks it asks for.
2. **Senders**: add the address emails should come from and confirm it. Using your own domain, with the DNS records Brevo shows, is much less likely to land in spam than a free Gmail address.
3. **SMTP & API → API Keys**: create an **API key** (not an SMTP key).
4. In Render → Environment add:

```
BREVO_API_KEY=...
EMAIL_FROM=the-verified-address
EMAIL_FROM_NAME=4Hub Trading Lab
```

5. Open `/forgot-password`, enter your own email, and use the link. If nothing arrives, check spam, then the Render log for `password reset email failed`. A 401 means a wrong key, or Brevo is blocking Render's address: review **Security → Authorised IPs** in Brevo.

No Shell (free plan)? Run it on your own computer, using the database's **External** URL:

```bash
npm ci --include=dev
export DATABASE_URL='<External Database URL>?sslmode=require'
npm run migrate
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-unique-password' npm run seed:admin
```

On Windows PowerShell set variables with `$env:DATABASE_URL='...'`, one per line, instead of `export`.

Check the site from your computer: `npm run smoke -- https://YOUR-SERVICE.onrender.com`.

## 5. Switch on 4HUB AI

1. Sign in at platform.claude.com, add billing credit and **set a monthly spend limit**. 4HUB limits each member, not your total bill.
2. **API Keys → Create key**. Copy it once.
3. In Render → Environment add `ANTHROPIC_API_KEY=<key>` and save. Render redeploys.

Optional settings (defaults shown): `AI_MODEL=claude-sonnet-5-6`, `AI_FREE_DAILY_LIMIT=5`, `AI_PREMIUM_DAILY_LIMIT=50`, `AI_REQUESTS_PER_MINUTE=6`, `AI_RETENTION_DAYS=90`.

**Test all four** (the code has never called the real model): ask a question; explain a signal; analyse a chart screenshot; review a journal with a few entries. If you get an error, look in Render logs for `AI request failed` and its `providerStatus`: 401 means a wrong key, 429 a rate or spend limit, 400 or 404 usually a model or request problem.

**Add your knowledge.** Admin menu → **AI knowledge**: paste the Golden Bull Strategy, choose "Golden Bull Strategy", choose who may use it, set **Published**. Until then the AI says it has no strategy material.

## 6. M-Pesa (Daraja)

Important: 4HUB sends **PayBill** requests (`CustomerPayBillOnline`). A **Till number (Buy Goods) will not work** without a code change.

**Sandbox first**

1. Register at developer.safaricom.co.ke → create an app with **M-Pesa Express** (Lipa na M-Pesa Sandbox).
2. Copy the consumer key and secret; take the test shortcode and passkey from the M-Pesa Express simulator page.
3. Invent a callback token: `openssl rand -hex 24`.
4. Add in Render:

```
PAYMENT_PROVIDERS=mpesa
MPESA_ENV=sandbox
MPESA_CONSUMER_KEY=...
MPESA_CONSUMER_SECRET=...
MPESA_SHORTCODE=...
MPESA_PASSKEY=...
MPESA_CALLBACK_TOKEN=...
```

The callback address is sent automatically with each request; you do not register it.

**Going live** needs a business PayBill, then **Go Live** on the Daraja portal. Safaricom approves it and provides production credentials and passkey. Allow days or longer. Then replace the values and set `MPESA_ENV=production`. Test with one small real payment.

## 7. Cards (Paystack)

1. Create a Paystack business account for Kenya and complete verification.
2. **Settings → API Keys & Webhooks**: copy the **test secret key**.
3. Webhook URL: `https://YOUR-DOMAIN/api/webhooks/payments/card`
4. In Render: `PAYSTACK_SECRET_KEY=sk_test_...` and `PAYMENT_PROVIDERS=card` (or `mpesa,card` for both).
5. Pay with a Paystack test card and confirm the account becomes premium. Then switch to the live key and live webhook.

Check prices under **Admin → Plans** before taking money.

## 8. Your own domain

Render → service → **Settings → Custom Domains** → add it and create the DNS record shown. After the certificate is issued, change `WEB_ORIGIN`, `WEB_PUBLIC_URL` and `API_PUBLIC_URL` to the new address, and update the Paystack webhook. All three must match the address in the browser, or sign-in fails with 403.

### Footer contact details

These are read when the site is built, so redeploy after changing them. Leave any you do not have unset.

```
VITE_SUPPORT_EMAIL=
VITE_SOCIAL_X=
VITE_SOCIAL_YOUTUBE=
VITE_SOCIAL_INSTAGRAM=
VITE_SOCIAL_TELEGRAM=
VITE_SOCIAL_WHATSAPP=
```

Social values must be full `https://` addresses. Have a lawyer review `/terms`, `/privacy`, `/risk`, `/refunds` and `/cookies`; they are marked as drafts.

## 9. Fill the site

- **Resources → Courses:** four starter groups exist (Getting started, Golden Bull Strategy, Risk management, Trading psychology). They stay hidden until they have a published video.
- **Resources → Videos:** add YouTube links and choose a course for each, including videos you added before.
- Post your first signal and check the community rooms.

## 10. Before inviting members

- [ ] Admin sign-in works and `/api/health` returns OK.
- [ ] An upload (signal chart) is still there after a redeploy. If not, `UPLOAD_DIR` is not on the disk.
- [ ] A test payment upgrades a test account.
- [ ] Database backups are on (paid plan), and you have restored one once. See `DEPLOYMENT.md` section 5.
- [ ] Privacy policy says that questions, chart images and journal notes (for AI review) go to Anthropic.
- [ ] You have taken legal advice on selling signals in Kenya, and on the Data Protection Act.
- [ ] A password-reset email arrives and its link works.

## Troubleshooting

| What you see | Fix |
|---|---|
| Build: `Cannot find type definition file for 'node'` | Use `npm ci --include=dev` in the Build Command. |
| Start: `Invalid environment configuration` | The message names the variable to fix. |
| Sign-in gives 403 | The three URL variables must equal the browser address. |
| "4HUB AI is not switched on" | `ANTHROPIC_API_KEY` is missing; save and redeploy. |
| Payment stays pending | Wrong webhook URL, `API_PUBLIC_URL` or callback token. |
| Deploy fails at pre-deploy | Read the SQL error in the log; check `DATABASE_URL`. |

Updating later: push to `main`; Render builds, migrates and restarts (short downtime). Take a database backup first whenever `apps/api/migrations/` has a new file.
