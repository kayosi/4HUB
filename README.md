# 4HUB

Responsive **web application** (desktop, tablet, mobile browsers) for a trading community and premium
trading-content platform. One codebase; no native apps, no PWA.

## Stack
- **Web:** React 19 + TypeScript + Vite, React Router, plain CSS design system (`apps/web/src/styles`)
- **API:** Fastify + TypeScript, Zod validation, Argon2id password hashing, pino logging
- **Database:** PostgreSQL, plain-SQL migrations (`apps/api/migrations`)
- **Tests:** Vitest (API integration tests on in-memory Postgres; web tests with Testing Library)

## Quick start
```bash
cp .env.example .env            # edit values; never commit .env
docker compose up -d            # local PostgreSQL
npm install
npm run migrate
npm run seed:admin              # optional: needs ADMIN_EMAIL / ADMIN_PASSWORD in .env
npm run dev                     # web http://localhost:5173, API http://localhost:4000
```
Quality gate (also run in CI): `npm run check` (lint, typecheck, tests, build).

## Architecture
```
apps/api/src
  app.ts            app factory (helmet, CORS, cookies, rate limit, CSRF origin check, error handler)
  config.ts         env validation (fail fast)
  db/               pool, transactions, migration runner, repositories
  auth/             roles, argon2 password hashing, token hashing
  plugins/auth.ts   session resolution + requireAuth / requireRole(...)
  routes/           auth, me, areas (member / moderation / admin), rooms (member + staff)
  lib/mailer.ts     notification seam (log-only for now)
apps/web/src
  styles/           design tokens + components CSS
  components/ui     Button, Field, Card, Badge, Alert, Spinner, empty/error/access-denied states
  components/layout Header, Footer, public + dashboard layouts
  auth/             AuthContext, RequireAuth / RequireRole guards
  pages/            Landing, Login, Register, Forgot/Reset password, Pricing, Dashboards, Profile
```
**Adding a module later** (payments, bots, copy trading, community): add a route plugin under
`apps/api/src/routes`, register it in `app.ts`, add a SQL migration, and add pages under `apps/web/src/pages`.

## Signals (core product)
- **Domain:** asset, direction, timeframe, entry, SL, TP1-3, risk, analysis, teaser, free/premium visibility,
  active/closed status, result (TP hit / SL hit / breakeven / cancelled), pips, timestamps, chart screenshots, and an
  append-only update history (`signal_updates`) written in the same transaction as every change.
- **Posting:** admin only. `/admin/signals/new` is a single screen (paste or drop charts, tab through levels, publish).
  Edits, "move SL to breakeven", notes, closing and result recording live on `/admin/signals/:id/edit`.
- **Engagement:** reactions (one per member), comments (moderators/admins can remove), bookmarks, de-duplicated view counter.
- **Promoting members:** until payments exist, admins change roles in the admin dashboard (`PATCH /api/admin/users/:id/role`).

### Premium content protection
- All signal output goes through `serializeSignal` (`apps/api/src/signals/serialize.ts`), a whitelist: a locked response
  never contains entry, stop, targets, analysis, pips, images, stats or update history. Nothing is hidden with CSS/JS.
- Chart files are stored outside any web root under random 192-bit keys (`UPLOAD_DIR`, default `.data/uploads`) and are
  only served by `GET /api/signals/:id/images/:imageId`, which checks the viewer's role on **every** request
  (`Cache-Control: private, no-store`). File type is verified from the file's bytes, not the client's header.
- Premium comments, reactions and bookmarks require premium access server-side too.
- The API and web app must share an origin in production (reverse proxy) so image requests carry the session cookie.

## Billing & subscriptions
**Plans** (`plans` table, admin-editable at `/admin/plans`): name, price (integer minor units), currency, duration, features,
active flag. A plan's `tier` maps to capabilities in `apps/api/src/billing/tiers.ts`; adding VIP or Copy Trading means a new
registry entry plus plans, with no change to checkout, webhooks or subscription logic.

**One authorization rule.** *Premium is not a role.* `can(user, capability)` in `auth/access.ts` is the only place that decides
who may see paid content; signal serialization, images, comments, reactions, bookmarks and route guards all use it. Access is
*derived* from subscription dates at request time (`billing/subscriptions.ts`), so it lapses exactly on schedule with no cron job.
A test fails the build if premium logic is duplicated elsewhere.

**Subscription states** (derived): `active` -> `grace` (renewal overdue, access kept for `SUBSCRIPTION_GRACE_DAYS`) -> `expired`;
`cancelled` = access ended by a refund or an admin. Members who cancel keep access to the period end with no grace.
Purchases stack: renewing early adds time to the end of the current period. A full refund takes back the period it bought.

**Payment flow.** Checkout (server prices from the DB, ignores/rejects any client price) -> provider initiation -> *pending*
payment -> signed webhook -> **server-to-server verification with the provider** -> amount/currency must match the checkout
snapshot -> one transaction marks the payment paid, adds subscription time, issues the invoice. The browser only ever *reads*
status; nothing the frontend says can grant access.

**Webhook safety.** Signature/secret checked against the raw body; `(provider, event_id)` is unique (redelivery is a no-op);
`payment_id` is unique on the period ledger (a payment can grant time once even if confirmed by different events); status
changes are guarded transitions; failures never undo successes; every money/access change is written to `audit_log`.

**Providers** implement one interface (`billing/providers/types.ts`): `mpesa` (Daraja STK push), `card` (Paystack hosted
checkout; card data never touches 4HUB), `mock` (sandbox, dev/test only). See `.env.example`.

## Production

Full guide: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** (recommended host, step-by-step setup, payment providers, backups, troubleshooting, known limitations).

```bash
npm ci --include=dev            # include dev tools: the build needs them even when NODE_ENV=production
npm run build                   # API (tsc) + website (vite) -> apps/api/dist, apps/web/dist
npm run migrate                 # needs only DATABASE_URL; safe to repeat
npm run seed:admin              # once; needs DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD
npm start                       # API on $PORT (default 4000); also serves the website when WEB_DIST_DIR=apps/web/dist
npm run smoke -- https://your-domain   # read-only post-deploy check
```
In production the server **refuses to start** unless `WEB_ORIGIN`, `WEB_PUBLIC_URL` and `API_PUBLIC_URL` are public `https://` addresses, `PAYMENT_PROVIDERS` does not include `mock`, and every listed provider has its credentials. `/api/health` returns 503 when the database is unreachable.

### Before going live
1. Exercise the M-Pesa and Paystack adapters against their **sandboxes** with real credentials; they are covered by contract tests
   against recorded request/response shapes, not yet by live calls.
2. Set `PAYMENT_PROVIDERS` without `mock`; configure the Paystack webhook (`/api/webhooks/payments/card`). M-Pesa callbacks are built from `API_PUBLIC_URL`.
3. Keep `MPESA_CALLBACK_TOKEN` and `PAYSTACK_SECRET_KEY` in the host's secret store. Review KES prices in `/admin/plans`.
4. Run PostgreSQL 13+ (migration 003 uses `gen_random_uuid()`).
5. **Password-reset email is not implemented** (the server logs "no mailer is configured"); decide how members recover accounts. See the limitations in the deployment guide.

## Community rooms
Categorised discussion spaces (`community_rooms`, migration 004): general discussion, trading discussion, market analysis and
premium community. Rooms are `public` or `premium`; a premium community room is always premium (API validation + DB constraint).
- **Access:** premium rooms use the new `premium_community` capability from the tier registry, checked only through `can()`
  (same single rule as signals), so subscription expiry, grace and revocation apply immediately. Staff can enter every room.
- **Visibility:** the lobby (`GET /api/rooms`) lists active rooms to everyone with a `locked` flag; `guidelines` (member-only
  content) is returned only by `GET /api/rooms/:slug` to viewers who may enter (401 for visitors, 403 `PREMIUM_REQUIRED`
  for free members; both carry only the public summary). Archived rooms return 404 to everyone but staff.
- **Management:** moderators and admins use `/api/staff/rooms` (list, create, edit, archive, restore) and the web pages under
  `/staff/rooms`. Slugs are immutable; there is no delete. Every change is written to `audit_log`.
- **Not yet built:** messaging/chat, notifications and moderation workflows.

### Messaging (Prompt 4B)
Chat inside community rooms (`room_messages`, migration 005). Messaging always requires a signed-in user, even in public rooms.
- **Access:** every chat endpoint (history, send, edit, delete, stream) goes through one `authorizeRoom()` check that reuses the
  room rules above, so a lapsed subscription locks chat like it locks the room page. Archived rooms are hidden from members and
  read-only for staff. A message is only reachable through its own room.
- **Endpoints (`/api/rooms/:slug/...`):** `GET messages?limit&before` (newest page first, `before` = cursor from `nextBefore`),
  `POST messages`, `PATCH messages/:id` (author only), `DELETE messages/:id` (author, or moderator/admin; staff deletes are
  audited; deleting wipes the content and leaves a tombstone), `GET stream` (Server-Sent Events).
- **Real time:** Server-Sent Events plus plain HTTP writes, with no extra infrastructure. The browser reconnects by itself and the
  client re-fetches the newest page on every (re)connect, so missed messages, edits and deletes are recovered. Open streams
  re-check session and room access every `CHAT_STREAM_RECHECK_MS` and are closed when access is lost. The hub is in-process:
  **run a single API instance**, or swap `chat/hub.ts` for a shared bus (PostgreSQL LISTEN/NOTIFY or Redis) before scaling out.
  If a reverse proxy sits in front, disable response buffering for `/api/rooms/*/stream` (`X-Accel-Buffering: no` is already sent).
- **Safety:** authors come from the session only (strict payloads reject `authorId` etc.); max 2000 characters; control and
  bidi-override/zero-width characters are rejected or stripped; sends, edits and deletes are limited per user
  (`CHAT_WRITES_PER_MINUTE`); retried sends are idempotent through an optional `clientId`; message text is stored as plain text and
  only ever rendered as text, never as HTML.
- **Not yet built:** notifications and moderation tools (reports, mutes, bans).

### Moderation (Prompt 4C)
Reporting, a moderator queue, message hiding/removal and account restrictions (migration 006). Moderation is a layer over rooms and
messaging, not a second system: it reuses the room access check, the role model, `audit_log` and the live-event hub.
- **Reports:** any signed-in member who can read a message can report it (`POST /api/rooms/:slug/messages/:id/report`) with a reason
  and optional details. One report per person per message; not your own message; not an already hidden/removed one. The reported
  text is **snapshotted** on the report, so edits, hiding or removal never change the evidence. Abuse limits (`REPORTS_PER_HOUR`,
  `REPORTS_PER_DAY`) are counted from stored reports, so they survive restarts. Reporters are never revealed to the reported member.
- **Queue and decisions (`/api/moderation/*`, moderators and admins):** list/filter reports, view one, resolve or dismiss it,
  and **hide** (reversible, text kept for staff), **unhide** or **remove** (permanent, text wiped) a message. Hide/remove need a
  reason, which the author is shown, settle every open report on that message, and are broadcast over the existing live stream
  without the reason or the hidden text.
- **Rank rule:** moderators act on members; administrators on moderators and members; nobody on administrators or themselves.
  Nobody closes a report they filed or one about themselves.
- **Restrictions (`/api/admin/*`, administrators only):** `muted` (can read, report and delete their own messages, cannot post or
  edit) and `suspended` (every request except logout/login is refused with the reason). Reason required; optional duration;
  they expire on their own and can be lifted. History is kept. Enforced centrally in the auth plugin and the shared room check,
  and open live streams close within `CHAT_STREAM_RECHECK_MS`.
- **Audit:** `report.resolved`, `report.dismissed`, `message.hidden`, `message.unhidden`, `message.removed`, `user.restricted`,
  `user.restriction_lifted`. Hide/remove entries keep a snapshot of the content, because the chat copy is wiped on removal.
- **Not yet built:** appeals, automatic moderation. People learn of moderation actions through in-app notifications (below).

### Notifications (Prompts 4D and 4E)
In-app notifications (`notifications`, `announcements`; migration 007) with a notification center and preferences screen in the web app.
There is no email, SMS or push: the backend is the storage, creation and retrieval layer other channels could sit on later.
- **Decoupled by design:** business code never creates notifications. Signals, billing and moderation announce plain **domain
  events** after their change is committed (`src/events.ts`), and `notifications/handlers.ts` is the only file that turns events into
  notifications. A failing listener is logged and never fails the payment, signal or moderation action that raised it.
- **What is notified:** new signals; signal updates and closures; subscription activated / renewed / granted / revoked; payment
  succeeded / failed / refunded; subscription ending soon, in grace, and expired; moderation outcomes (your message hidden, removed
  or restored, your account muted/suspended/restored, and "your report was reviewed" to reporters); and admin announcements.
  Mentions and replies do not exist in the community yet, so they are not notified.
- **Who gets what:** signal notices go to members who opted in (`notification_prefs`), excluding the author. Updates and closures of
  *premium* signals go only to people who can currently view them (the central `can()` over the real entitlement). Payment,
  subscription and moderation notices are always sent. Announcements respect the "announcements" preference (off by default)
  unless marked `important`.
- **Never leaks premium content:** a notification may only contain what a signal's public (locked) view already shows. Premium update
  text, entry, stops and targets are never copied into one, because a notification can outlive a subscription.
- **No duplicates:** every notification has a `dedupe_key` built from the real-world event (for example `payment:<id>:succeeded`,
  `signal:<id>:update:<updateId>`), with a unique `(user_id, dedupe_key)` constraint. Replaying an event, redelivering a webhook or
  racing two requests creates at most one row. Fan-outs are chunked and re-runnable.
- **API (`/api/notifications`, signed-in members, own notifications only; no user id is ever accepted):** `GET /` (newest first,
  `limit`, `before` cursor from `nextBefore`, `category`, `unread=true`; includes unread counts), `GET /unread-count`,
  `POST /:id/read` (idempotent; another user's id is a 404), `POST /read-all` (optional `category`).
  Admin: `POST /api/admin/announcements` (with an optional idempotency `clientId`), `GET /api/admin/announcements`,
  `POST /api/admin/notifications/sweep`.
- **Time-driven notices (the one background job):** subscriptions lapse by the calendar, so nothing happens at that moment for an
  event to hang on. `NotificationService.sweepSubscriptions()` finds subscriptions near the end of their period, in grace, or just
  expired, and is idempotent. A plain in-process timer runs it every `NOTIFICATION_SWEEP_MS` (default 15 min, `0` = off, started in
  `index.ts`); the admin endpoint lets an external scheduler do it instead. No queue or worker is involved.
- **Notification center (`/notifications`, any signed-in member):** newest first, with category and unread-only filters; unread items
  carry an explicit "Unread" label (not just colour); mark one or all as read (scoped to the active category when filtered);
  "Load more" cursor paging; links to the signal, payment, billing page or room a notice is about. The unread count shows on a bell in
  the header, on the mobile Menu button and in the sidebar. There is no push channel, so the count refreshes on window focus and every
  60 seconds while the tab is visible (`notifications/NotificationsContext.tsx`); a failed refresh keeps the last number and never
  shows an error. The count is stored with the user it belongs to, so it cannot appear for the next person after an account switch.
- **Preferences (`/notifications/preferences`):** exactly the three switchable kinds the server applies (`newSignals`,
  `signalUpdates`, `announcements`), saved through `PATCH /api/me` with only `notificationPrefs`, effective from the next event.
  Payments, subscription and community notices are listed as "Always on". The Profile page links here instead of repeating the checkboxes.
- **Limits:** events are announced in-process after commit, so a crash in that instant can lose a notification (replays are safe).
  Fan-out to very large audiences happens inside the request; at that scale move it to a worker or outbox (only `events.ts` changes).
  There is no retention or clean-up of old notifications yet.

### Marketplace catalogue (Prompt 5A)
A browsable catalogue of trading bots and Expert Advisors (`marketplace_products`, `marketplace_product_images`; migration 008). It is
**catalogue only**: there are no purchase, licence, download or trading-execution tables or endpoints, and product pages say that
purchasing is not open yet (`purchasable: false` from the API) instead of showing a buy button.
- **Listing:** name, URL name (fixed at creation), summary, description, platform (MT4 / MT5 / cTrader), type (Expert Advisor or trading
  bot), category (scalping, trend following, grid, news trading, hedging, multi-strategy, other), version, developer or publisher,
  free/paid pricing, availability (available, coming soon, unavailable) and status (draft, published, archived).
- **Pricing:** integer minor units in one marketplace currency (`MARKETPLACE_CURRENCY`, default KES, from the billing currency list), so
  sorting and price filters compare like with like. Free means exactly zero and paid means a real price; this is validated on create
  and edit and enforced again by a database constraint.
- **Visibility:** only published listings exist for the public (visitors included). Drafts and archived listings, and their images,
  return 404 to everyone except administrators, who can preview them. Archiving removes a listing and its images from public view at once.
- **Public API (`/api/marketplace`):** `GET /products` (search `q`, filters `platform`, `kind`, `category`, `pricing`, `availability`,
  `sort` newest / price_asc / price_desc / name, `limit`/`offset`; returns `total`, `hasMore` and the marketplace `currency`),
  `GET /products/:slug`, `GET /products/:slug/images/:imageId`.
- **Search:** every word must appear in the name, summary, description or publisher, case-insensitively. Words are literal text: `%`, `_`
  and `\` act as word breaks and can never behave as SQL wildcards (a product is still found through its other words).
- **Administration (`/api/admin/marketplace/products`, administrators only, enforced on the server):** list all statuses, create (always a
  draft), edit, **publish** (requires at least one image; keeps the first publication date), **archive**, and manage images. Every change
  is audited (`marketplace.product.created|updated|published|archived|images_added|image_updated|image_removed`).
- **Images:** the same rules as signal images (private random-keyed storage, type decided from the file's bytes, never its name or declared
  type; PNG, JPEG or WebP only; size limit from `MAX_UPLOAD_MB`; all-or-nothing batches), plus at most 8 per listing, per-image
  description text for screen readers, "make cover", and a rule that a published listing keeps at least one image. Published images
  are served publicly with `nosniff` and a restrictive CSP; draft and archived images are administrator-only and never cached.
- **Web:** `/marketplace` (search, filters and sort live in the address bar; "Load more" paging), `/marketplace/:slug` (gallery, facts,
  price and availability), `/admin/marketplace` (manage listings) and `/admin/marketplace/new|:id/edit` (form, publication panel, image manager).
- **Header:** the header menu now collapses below 900px (it was 768px) because the full navigation, including Marketplace, needs about 850px.
- **Not yet built:** purchases, licences, downloads, reviews, per-publisher accounts, image metadata (EXIF) stripping, image reordering beyond
  "make cover".

### Marketplace purchases and protected downloads (Prompt 5B)
Members buy (or freely acquire) bots and Expert Advisors and download the files. Migration 009; no new payment system.
- **Payments reuse billing.** A product payment is an ordinary `payments` row with `product_id` instead of `plan_id` (a check requires one of
  the two). `BillingService.beginPayment()` (extracted from plan checkout) owns provider choice, idempotency and the provider call; the
  existing signed webhooks, server-to-server verification, amount check, redelivery handling, polling (`POST /api/billing/payments/:id/verify`),
  invoices and refunds apply unchanged. Billing calls `ProductSettlement` (`billing/settlement.ts`, implemented by `PurchaseSettlement` in
  `marketplace/purchaseService.ts`) inside the payment's own transaction, so money and access change together.
- **Tables:** `marketplace_purchases` (status `pending|completed|failed|cancelled|refunded`, source `payment|free`, frozen product snapshot,
  unique `entitlement_key` = one active entitlement per member and product), `marketplace_product_files`, `marketplace_downloads`.
- **Entitlement rule (one place):** `findEntitlement()` in `marketplace/purchaseRepo.ts` = a `completed` purchase that is not revoked. A
  full refund revokes it; a partial refund does not. Archiving a listing does not take away what a buyer owns.
- **Member API (`/api/marketplace`, signed in):** `POST /products/:slug/purchase` (paid: `{provider, phoneNumber?, idempotencyKey?}` -> pending
  payment; free: `{}` -> immediate entitlement; strict body, the price always comes from the catalogue), `GET /products/:slug/access`,
  `GET /purchases` (history with status, files only while entitled, download counts), and
  `GET /products/:slug/files/:fileId/download` (the only way to get a file). Errors: `ALREADY_OWNED`, `PURCHASE_PENDING`,
  `PRODUCT_NOT_AVAILABLE` (409), `PURCHASE_REQUIRED` (403), `DOWNLOAD_LIMIT` (429), `FILE_UNAVAILABLE` (404).
- **Downloads:** served as `application/octet-stream` attachments with `nosniff` and `no-store`; storage keys and paths are never returned.
  Limits: `MARKETPLACE_DOWNLOADS_PER_DAY` per member per product and `MARKETPLACE_DOWNLOADS_PER_MINUTE` per client. Every download is
  recorded. A product with no file is not purchasable.
- **Admin (`/api/admin/marketplace/products/:id/files`, administrators only):** list, upload (multipart), delete, and an audited
  "check download". Uploads are an allow-list (`.ex4 .ex5 .algo .mq4 .mq5 .mqh .set .cs .txt .md .pdf .zip`) judged by name and bytes
  (`marketplace/fileRules.ts`): program headers (PE/ELF/Mach-O/shebang), HTML/SVG/script text and malformed PDFs are refused; ZIP tables of
  contents are scanned for programs, scripts, pages and unsafe paths (nothing is extracted). Names are sanitised; at most 5 files, `MARKETPLACE_FILE_MAX_MB` each.
- **Web:** product page access panel (sign in / buy / get free / pending / owned with downloads), `/marketplace/:slug/checkout`,
  `/purchases` (history, statuses, downloads), a dashboard card, product-aware payment status, and a file manager in `/admin/marketplace/:id/edit`.
- **Limits worth knowing:** uploads are not virus-scanned (add a scanner before accepting files from anyone but trusted administrators);
  `.algo` packages are only checked for program headers because they legitimately contain assemblies; files are read into memory
  (fine at the default 25 MB; use streaming/object storage before raising it much); admin revenue totals include product payments.

### Marketplace licensing (Prompt 5C)
Every purchased or freely acquired product gets one licence key the owner pastes into their bot; 4HUB validates keys but never runs bots. Migration 010.
- **Issuance:** `MarketplaceLicenses.issueForPurchase()` (`marketplace/licenseService.ts`) runs inside the same transaction that grants the
  purchase entitlement (`PurchaseSettlement.paid` and free acquisition), so a licence exists exactly when a verified entitlement does. It
  refuses any purchase that is not `completed`, not revoked and holding the entitlement key, copies user/product from the purchase (never a
  request), and is idempotent (`purchase_id` is unique). Purchases made under 5B are licensed on the owner's first view of `/licenses`.
- **Keys:** `4H-XXXX-XXXX-XXXX-XXXX`, 80 random bits, Crockford base32 (no I/L/O/U). Stored as given (the owner must be able to read it back); treat the
  table like credentials. A refunded purchase gets a new key if it is bought again; revoked keys are never reused.
- **Status:** `active | expired | suspended | revoked`. `effectiveStatus()` is the one rule: revoked, or a purchase that is no longer valid, wins;
  then suspended; then expired (`expires_at` in the past); else active. Purchases issue perpetual licences (`expires_at` null) because products are
  one-off; there is no renewal flow, and `expires_at` exists for products that need one later.
- **Validation:** `POST /api/licenses/validate` `{licenseKey, productSlug}`, no session, rate limited (`LICENSE_VALIDATIONS_PER_MINUTE`, default 60).
  Valid or refused-but-known keys return `{valid, status, product, expiresAt, checkedAt}`; unknown, malformed and wrong-product keys all return exactly
  `{valid:false, status:'invalid'}`. Valid checks update `last_validated_at`/`validation_count`; refusals of real keys are audited at most once an hour per licence.
- **Member API:** `GET /api/marketplace/licenses`, `GET /api/marketplace/licenses/:id` (own only; others look nonexistent).
- **Admin API (administrators only):** `GET /api/admin/marketplace/licenses?status&q&limit&offset`, and `POST .../:id/suspend|reactivate|revoke` with `{note}` (3-300
  characters, audit only, never shown to the member). Repeating an action is harmless; revoked is final; reactivation needs a still-valid purchase.
- **Refunds:** a full refund revokes the licence in the refund's transaction (`reason_code = refunded`); a partial refund does not.
- **Audit:** `marketplace.license.issued|suspended|reactivated|revoked|validation_refused`, with the acting administrator where there is one.
- **Web:** `/licenses` (keys with copy, status, dates, plain-language reasons), `/admin/licenses` (search, status filter, suspend/reactivate/revoke with a reason).
- **Limits worth knowing:** licences are not bound to a broker account or machine (anyone holding a key can validate it); there is no per-key
  activation limit; members are not notified when a licence is suspended or revoked; the validation endpoint is limited per client address only.

### Marketplace versions and reviews (Prompt 5D)
Releases with their own protected files and release notes, and verified-buyer reviews with ratings. Migration 011.
- **Versions** (`marketplace_versions`; files link through `marketplace_product_files.version_id`): `draft -> published <-> withdrawn`. A draft can change
  everything (number, date, notes, platform notes, files, or be deleted). Once published, number, date and files are frozen; only the notes can be
  corrected. To replace a file, withdraw the version and publish a new one. A version needs at least one file to publish. "Superseded" is derived: a published
  version that is not the latest (newest release date, then publish time). Publishing or withdrawing keeps the listing's `version` equal to the latest
  published release (an admin edit of that field is overwritten by the next publish/withdraw).
- **Files** reuse the 5B pipeline unchanged (`fileRules.ts` inspection, private storage, random keys, attachment downloads); uploads for products and versions share
  `marketplace/uploads.ts`. Files with no `version_id` are the product's own files (5B behaviour). "What you get now" = own files + the latest published version's files.
  A product is purchasable only if something is downloadable (own files or a published version's files).
- **Downloads of release files** use the existing gate (`GET /api/marketplace/products/:slug/files/:fileId/download`): purchase entitlement, then (new) licence, then the daily
  limit. A draft release's file is a 404 for everyone; a withdrawn release returns `VERSION_UNAVAILABLE`; superseded releases stay downloadable.
- **Licence gate (changed from 5C):** downloads now also require that the member's licence for the product is not suspended, revoked or expired
  (`MarketplaceLicenses.allowsDownload`, error `LICENSE_INACTIVE`). A member with several licences needs at least one active; a member with none is not blocked.
- **APIs:** `GET /api/marketplace/products/:slug/versions` (public: published releases and notes; owners also get files and withdrawn releases).
  Admin: `GET|POST /api/admin/marketplace/products/:id/versions`, `PATCH|DELETE /versions/:versionId`, `POST /versions/:versionId/publish|withdraw`,
  `POST|DELETE /versions/:versionId/files[/:fileId]`. Withdraw needs a note (audit only, buyers see a fixed sentence).
- **Reviews** (`marketplace_reviews`, unique per member and product): `GET /api/marketplace/products/:slug/reviews?sort=newest|oldest|highest|lowest&limit&offset`
  (public; includes the rating summary and, when signed in, a `viewer` block), `POST` to review, `PUT .../reviews/mine` to edit. Eligibility is decided by the server:
  a completed, un-revoked purchase (paid or free). 1-5 rating, optional title (100), body 10-2000, plain text only, rate limited (`REVIEW_WRITES_PER_MINUTE`).
  A review counts (is shown and averaged) only while it is `published` AND its purchase still holds, so a refund removes it from the numbers automatically;
  the average is always computed live (one decimal) from what counts. Authors can edit while published and still entitled; a moderated review is locked.
- **Moderation:** moderators and administrators: `GET /api/staff/marketplace/reviews?status`, `POST .../:id/hide|remove|restore` with a note (audit only). Hidden = temporary,
  removed = taken down; both are restorable. Repeating an action is harmless.
- **Audit:** `marketplace.version.created|updated|published|withdrawn|deleted|file_added|file_removed`, `marketplace.review.created|edited|hidden|removed|restored`.
- **Web:** product page gains version history and ratings and reviews (sort, load more, write, edit); `/admin/marketplace/:id/edit` gains a version manager;
  `/staff/reviews` for moderation (linked from the moderation queue).
- **Limits worth knowing:** catalogue cards do not show ratings yet; reviews cannot be deleted by their author or reported by readers; no notification is sent
  when a version is published, withdrawn or a review is moderated; release notes are plain text (no formatting).

### Signal lifecycle and track record (Prompt 5E)
Real recorded outcomes, calculated transparently. Migration 012. Nothing is estimated, inferred from market data or invented.
- **Lifecycle** (extends `signals` / `signal_updates`, nothing duplicated): every signal is published when created (there is no draft state: publishing triggers the feed, notifications
  and premium gating), then `published -> entry_reached -> tp_hit | sl_hit | breakeven | closed_manual`, or `published -> cancelled | expired` (never entered).
  New fields: `entry_reached_at` and `result_at` (when the outcome happened, as stated by the administrator; `closed_at` stays "when it was recorded").
  Rules live in `signals/lifecycle.ts`: a stop-loss "hit" needs the stop on the loss side of entry; take-profit hits cannot carry negative pips and stop hits cannot carry positive pips;
  a trade whose entry was reached cannot be cancelled or expired; outcome times cannot precede publication or entry, or be in the future (60 s clock tolerance).
- **Admin endpoints** (administrators only): `POST /api/admin/signals/:id/close` (strict body; **idempotent**: the same outcome again returns the signal and records nothing twice, a different
  outcome is a 409), `POST .../entry-reached` (idempotent; the first recording stands), `POST .../correct-outcome` (needs a reason; the before/after is written to the signal history, which members
  can read, and the signal is marked "corrected" in the track record). Simultaneous requests are safe: closes and corrections are guarded updates, so exactly one changes the row.
  Closed signals' published levels still cannot be edited; the original entry/stop/TP1 are recoverable from the audit history.
- **Public endpoints:** `GET /api/performance` (aggregates only, cached 60 s) and `GET /api/performance/signals` (one whitelisted line per signal; level-based numbers and pips only for people
  who may see that signal, same rule as the feed). Rate limited (`PERFORMANCE_REQUESTS_PER_MINUTE`). Filters: `from`, `to` (publication day, both included), `asset`, `direction`, `timeframe`, `visibility`.
- **Methodology v1.0** (`signals/performance.ts` is the single definition; the API serves it to the page):
  - *Eligible* = every signal published in the period (free and premium), whatever happened to it. Period = publication day (UTC).
  - *Win* = take profit hit, or closed manually with pips > 0. *Loss* = stop loss hit, or closed manually with pips < 0. *Breakeven* = breakeven, or closed manually with pips = 0.
    *Closed, no outcome recorded* (`unscored`) = closed manually without pips (or closed with no result): shown separately, never a win or a loss. *Open* = active. *Cancelled* and *Expired* = never a trade.
    Always: `eligible = completed + open + cancelled + expired`, `completed = win + loss + breakeven + unscored`.
  - **Win rate = wins / (wins + losses + breakevens)**, percent with one decimal. Breakevens stay in the denominator; open, cancelled, expired and no-outcome signals are not in it. Below 10 scored signals the page shows
    counts and an explanation instead of a percentage (`sufficient`).
  - *Planned reward-to-risk* = |TP1 - entry| / |entry - stop| at the levels as first published, averaged over all eligible signals (including open ones, so no hindsight).
  - *Result in R* (closed, scored signals only): TP hit = distance to the TP that was hit / original risk; stop hit = distance to the final stop / original risk (-1R if never moved); breakeven = 0R. Assumes exits at the exact
    recorded prices (no spread or slippage). Not stated when the entry was changed after publishing, or for manual closes (no exit price is recorded); those are counted as "unavailable" and left out of the average.
  - **Deliberately not calculated:** profit/return/account growth (no position sizes or broker data), total or average pips (staff-entered, instrument-dependent, not addable), per-strategy results (no strategy field).
  - Records whose pips contradict their result (older data) are counted and reported, not hidden.
- **Web:** `/performance` (public; footer link): risk warning at the top and bottom, filters, summary, outcome strip and legend with every outcome at equal weight, planned vs realized R with their caveats, breakdowns by instrument, direction,
  access and month, a signal-by-signal list, and the methodology. Administrators get "Entry reached", the extended close form (manual close, expiry, outcome time) and a correction form on `/admin/signals/:id/edit`.
- **Limits worth knowing:** outcomes are recorded by staff, not detected from prices, and are not independently audited; reports load the selected signals and aggregate in application code (fine at current volume; move to SQL
  aggregates if signal volume grows into the tens of thousands); `expired` is recorded by an administrator (signals have no expiry date, so nothing expires automatically); no notification is sent for entry reached or corrections.

## Security model
- Sessions: random 256-bit token in an `httpOnly`, `SameSite=Lax` (`Secure` in production) cookie; only its SHA-256 hash is stored.
- Authorization is enforced **server-side** (`requireRole`); frontend guards are UX only.
- Roles: visitor (unauthenticated), `free`, `premium`, `moderator`, `admin`. Registration always creates `free`.
- Login/register/reset are rate limited; unknown email and wrong password are indistinguishable; reset requests never reveal whether an email exists.
- Password reset tokens are single-use, expire (default 30 min), and sign the user out everywhere.
- No secrets in code; all configuration via environment variables.

## Admin dashboard (Prompt 6A)

Administrators manage the platform from `/admin`: a hub of sections with live counts, plus Users (search, filter, paginate, detail, confirmed role changes), Subscriptions, Purchases and entitlements, Announcements and a read-only Audit log. Billing, plans, licences, marketplace listings, rooms, moderation and reviews reuse their existing pages. Every endpoint is admin-only on the server (`/api/admin/*`), lists are paginated and validated, role changes are audited, and audit data is redacted. See `PROJECT_INSTRUCTIONS.md` section "Admin dashboard" for conventions.

## Platform analytics (Prompt 6B)

Administrators open `/admin/analytics` for users, subscriptions and revenue, signals, marketplace and community figures over a chosen UTC date range (up to a year). Every number comes from recorded data, every metric has a written definition on the page, revenue counts only verified payments, and signal performance uses the same methodology as the public track record. See `PROJECT_INSTRUCTIONS.md` section "Platform analytics" for definitions and conventions.

## Performance (Prompt 6D)
Measured on PostgreSQL 16 with a seeded database (20k users, 6k signals, 400k views, 400k chat messages, 500k notifications, 40k payments, 300k audit rows), using `apps/api/scripts/perf-benchmark.ts`.

| Area | Before | After | Why |
|---|---|---|---|
| Public track record (`/api/performance`, `/signals`) | 76-81 ms median, 120-135 ms p95 | 3-4 ms median | One shared, change-validated snapshot instead of re-reading and re-classifying every signal on each anonymous request (the first request after a signal change, or after 60 s, rebuilds it at the old cost) |
| Admin purchases / billing summary | 30 / 42 ms | 10 / 19 ms | Indexes on `created_at` for newest-first lists (migration 014) |
| Analytics users / community | 220 / 240 ms | 150 / 163 ms | Index on `room_messages (created_at)` |
| Authenticated request overhead | 3 sequential lookups | 2 | Restrictions and entitlement are loaded concurrently |
| Marketplace analytics | 31 queries | 13 | Top-product lookups batched (70 -> 44 ms at 1.5 ms network latency) |
| Web entry bundle | 530.7 kB (145.7 kB gzip) | 258.1 kB (79.2 kB gzip) | Pages load on demand; first load including the shared chunk is 96 kB gzip |

Run it yourself against a scratch database: `DATABASE_URL=... npx tsx apps/api/scripts/perf-benchmark.ts` (see the script header for options). Deployment notes: serve `apps/web/dist/assets/*` with long-lived `Cache-Control` (file names are content-hashed) and gzip/brotli; apply migration 014 during low traffic on a large database (index creation blocks writes while it runs).

## Release QA (Prompt 6E)
The production build was exercised end to end over real HTTP against PostgreSQL (registration, sessions, password reset, payments through verified webhooks, entitlement, signals and track record, chat with live updates and moderation, marketplace purchase/download/licence/versions/reviews/refund, administration, audit and analytics: 150 checks), and in a real browser at 1440, 768, 390 and 360 px on every route. It found and fixed a phone layout defect (the whole page scrolled sideways for members with unread notifications). Remaining limitations are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#7-known-limitations-and-what-still-needs-you).

## Resources and training (Prompt 7)
A public **Resources** page (`/resources`, no sign-in) shows video lessons from YouTube; pressing a preview plays the video on the page (privacy-enhanced player, loaded only on demand), and every card links to YouTube. Underneath, a **"Want to be trained how to trade?"** form lets anyone ask for more learning resources, a personal instructor or both.

Administrators manage it at **Admin → Resources and training** (`/admin/resources`): add a video by pasting its YouTube link (a live preview appears; only the video id is stored), edit, reorder, hide as a draft, delete, and read the training requests (contact links, status new / contacted / closed). Requests hold personal details, so they are visible to administrators only and never appear in the audit trail. The form is rate limited (`TRAINING_REQUESTS_PER_HOUR`, default 5 per address), has a hidden anti-spam field, and ignores a repeat from the same email while its first request is still open.

Visitors' browsers contact YouTube for preview pictures (`i.ytimg.com`) and, only after pressing play, for the player (`www.youtube-nocookie.com`); the security policy allows exactly those two hosts. Mention this in your privacy policy. New installs and upgrades must run `npm run migrate` (migration 015 creates the two tables).


## Courses

Admins group videos under **Resources → Courses** (migration `020_courses.sql` adds four empty starter groups). Deploying to Render: see `docs/RENDER_GO_LIVE.md`.

## 4HUB AI

An educational assistant at `/ai`: questions, "Explain this signal", chart screenshot analysis (premium) and journal review (premium).

1. Run `npm run migrate` (adds `019_ai_assistant.sql`: conversations, messages, usage, knowledge).
2. Set `ANTHROPIC_API_KEY` on the server. Without it the assistant reports that it is not switched on. Model, limits, image size and retention are the `AI_*` variables in `.env.example`.
3. As an admin, publish the Golden Bull Strategy and other approved lessons at `/admin/ai-knowledge`. None ship with the code.

Before going live: members' questions, chart screenshots and (for journal review) journal text are sent to Anthropic, so say so in your privacy policy. Set a spend limit in the Anthropic console; 4HUB limits requests per member, not total cost. Conversations are purged after `AI_RETENTION_DAYS` of inactivity, when conversation history is next requested.

Rollback: the feature is off without a key. The migration only adds tables, so earlier code runs unchanged with them present.
