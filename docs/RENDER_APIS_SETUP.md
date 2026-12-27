# Connect the APIs to your Render service

Your site: `https://fourhub-949a.onrender.com`. All keys go into **Render → your web service → Environment → Add Environment Variable**, then **Save Changes** (Render redeploys). Never put a key in GitHub (your repository is public) or in a chat.

## 1. Fix the videos first

1. Push the latest code and wait for the deploy to show **Live**. The server now updates the database itself when it starts.
2. Open `https://fourhub-949a.onrender.com/api/resources`. You should see `{"courses":[...],"resources":[...]}`.
3. If you see `DATABASE_SCHEMA_OUTDATED`, check **Logs** for `Database migration failed`. If you see `DATABASE_UNAVAILABLE`, check `DATABASE_URL` and that the database still exists (free databases are deleted after 30 days).
4. An empty list means no videos are published. Add them under **Admin → Resources**.

## 2. Check the basic settings

| Setting | Value |
|---|---|
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

```
NODE_VERSION=22
NODE_ENV=production
DATABASE_URL=<Internal Database URL from your Render PostgreSQL page>
WEB_ORIGIN=https://fourhub-949a.onrender.com
WEB_PUBLIC_URL=https://fourhub-949a.onrender.com
API_PUBLIC_URL=https://fourhub-949a.onrender.com
WEB_DIST_DIR=apps/web/dist
UPLOAD_DIR=/var/data/uploads
```

`UPLOAD_DIR` needs a **Disk** mounted at `/var/data` (paid plans only). Without a disk, delete that line; uploaded signal charts and files are then lost on every redeploy.

No administrator yet? In **Shell** (paid) run `ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='long-unique-password' npm run seed:admin`. On the free plan, run it on your computer with the database's **External** URL (see `RENDER_GO_LIVE.md`, part 4).

## 3. Anthropic (4HUB AI)

1. platform.claude.com → add billing credit → set a **monthly spend limit**.
2. **API Keys → Create key**.
3. Render: `ANTHROPIC_API_KEY=<key>`
4. Test: ask one question at `/ai`. Publish your strategy under **Admin → AI knowledge**.

## 4. Brevo (password-reset email)

1. brevo.com → create an account → **Senders** → add and confirm the sending address.
2. **SMTP & API → API Keys** → create an API key (not an SMTP key).
3. Render:

```
BREVO_API_KEY=<key>
EMAIL_FROM=<the confirmed address>
EMAIL_FROM_NAME=4Hub Trading Lab
```

4. Test at `/forgot-password`. A 401 in the logs usually means a wrong key or Brevo's **Authorised IPs** blocking Render.

## 5. Safaricom Daraja (M-Pesa)

Needs a **PayBill**; a Till number will not work.

1. developer.safaricom.co.ke → create an app with **M-Pesa Express** (sandbox).
2. Copy the consumer key and secret; take the test shortcode and passkey from the simulator page.
3. Make up a long random callback token (48 letters and numbers).

```
MPESA_ENV=sandbox
MPESA_CONSUMER_KEY=...
MPESA_CONSUMER_SECRET=...
MPESA_SHORTCODE=...
MPESA_PASSKEY=...
MPESA_CALLBACK_TOKEN=...
PAYMENT_PROVIDERS=mpesa
```

For real money, use **Go Live** on Daraja, replace the values and set `MPESA_ENV=production`.

## 6. Paystack (cards)

1. paystack.com → Kenyan business account → **Settings → API Keys & Webhooks**.
2. Set the webhook URL to `https://fourhub-949a.onrender.com/api/webhooks/payments/card`
3. Render: `PAYSTACK_SECRET_KEY=sk_test_...` and `PAYMENT_PROVIDERS=mpesa,card` (or just `card`).
4. Pay with a test card, then switch to the live key.

Add a provider to `PAYMENT_PROVIDERS` only after its values are in: the server refuses to start with an incomplete one. Leave it empty until then. Check prices under **Admin → Plans**.

## 7. Footer contact details (optional)

`VITE_SUPPORT_EMAIL`, `VITE_SOCIAL_X`, `VITE_SOCIAL_YOUTUBE`, `VITE_SOCIAL_INSTAGRAM`, `VITE_SOCIAL_TELEGRAM`, `VITE_SOCIAL_WHATSAPP` (social values are full `https://` addresses).

## No key needed

YouTube videos and TradingView charts work without an API key. MetaTrader 5 import is not built.

## If a deploy fails

Open **Logs** and read the last error. `Invalid environment configuration` names the variable to fix. Render keeps the previous version running until a deploy succeeds.
