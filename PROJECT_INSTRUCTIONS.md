# 4HUB — Project Instructions

Read this file completely before starting any implementation task. Repository: https://github.com/kayosi/4HUB.git
(`main` is the source of truth; continue from it, never recreate the project.)

## 1. Purpose
4HUB is a responsive **web application** (desktop, tablet, mobile browsers) for a trading community and premium
trading-content platform. It is NOT a native app and NOT a PWA. One codebase; no separate mobile projects.

Delivered so far (feature work complete; 6C security audit, 6D performance, 6E release QA done): foundation (auth, roles, design system) · signals (core product) · billing and subscriptions ·
community rooms (Prompt 4A) · community messaging (Prompt 4B) · community moderation (Prompt 4C) · notification backend (Prompt 4D) · notification center and preferences (Prompt 4E) · marketplace catalogue (Prompt 5A) · marketplace purchases and protected downloads (Prompt 5B) · marketplace licensing (Prompt 5C) · marketplace versions and reviews (Prompt 5D) · signal lifecycle and track record (Prompt 5E) · admin dashboard and platform management (Prompt 6A) · platform analytics (Prompt 6B). Not built yet (do not start unprompted):
 email/SMS/push notifications (password-reset email exists), appeals, automatic moderation, courses, bots, copy trading.

## 2. Architecture and stack
npm workspaces monorepo.
- `apps/api` — Fastify 5 + TypeScript, Zod 4 validation, `pg` (PostgreSQL), Argon2id, pino. ESM (`.js` import suffixes).
- `apps/web` — React 19 + TypeScript + Vite, React Router, plain CSS (`src/styles/tokens.css`, `app.css`).
- Tests: Vitest. API integration tests run on in-memory Postgres (`pg-mem`) through `app.inject`; web tests use
  Testing Library with a mocked `fetch`.
- CI: `.github/workflows/ci.yml` runs `npm run check` (lint, typecheck, tests, build).

API layout (`apps/api/src`): `app.ts` (factory, registers route plugins under `/api`), `config.ts`, `db/` (pool,
`withTransaction`, migration runner, user repos), `auth/` (`roles.ts`, `access.ts`), `plugins/auth.ts`
(`requireAuth`, `requireRole`, `requireCapability`), `routes/`, domain folders (`signals/`, `billing/`, `rooms/`, `chat/`, `moderation/`, `notifications/`, `marketplace/`),
`errors.ts` (`AppError`, `badRequest`, `forbidden`, `notFound`, `conflict`), `lib/validate.ts` (`parse`).

A new module = route plugin in `routes/` + registration in `app.ts` + SQL migration + web pages + tests.

## 3. Database and migrations
- Plain SQL files in `apps/api/migrations`, applied in filename order, each in a transaction; **never edit an applied
  migration**, add the next number (`NNN_name.sql`). Current: 001 init, 002 profiles+signals, 003 billing, 004 community rooms, 005 room messages, 006 community moderation, 007 notifications, 008 marketplace catalogue, 009 marketplace purchases, 010 marketplace licences, 011 marketplace versions and reviews, 012 signal performance, 013 admin audit indexes (no migration for analytics), 014 performance indexes.
- Conventions: `uuid` primary keys generated in application code (`randomUUID()`), `timestamptz` timestamps,
  `check` constraints for enums, money as integer minor units.
- Keep SQL compatible with both PostgreSQL 13+ and `pg-mem` (tests): avoid regex or string-function (`length`, `char_length`) check constraints and partial indexes; enforce lengths in Zod.
- Every money/access/content-management change writes `audit_log` via `audit()` (`billing/repo.ts`), inside the same transaction.

## 4. Authentication and authorization
- Roles: `free`, `moderator`, `admin` (visitor = no session). **Premium is not a role**; it is derived from the
  subscription at request time.
- Sessions: httpOnly cookie, SHA-256 token hash stored. CSRF: Origin check on state-changing requests.
- **One rule for paid content:** `can(user, capability)` in `auth/access.ts`. Capabilities are defined per tier in
  `billing/tiers.ts` (`premium_signals`, `premium_community`). Never read `entitlement.capabilities`, compare roles to
  'premium', or re-implement subscription state elsewhere; `test/premium-access.test.ts` enforces this.
- Staff (`moderator`, `admin`) implicitly hold premium *content* capabilities (`STAFF_CAPABILITIES`) so they can moderate.
- Enforce authorization on the server for every request; frontend guards are UX only.
- Error semantics: 401 unauthenticated, 403 forbidden / `PREMIUM_REQUIRED`, 404 for resources the caller may not know about.

## 5. Security requirements
Validate all input with Zod (`parse()`); use strict objects for write payloads (no mass assignment); parameterised SQL
only; transactions for multi-step writes; no secrets in code (env via `config.ts`); locked/premium responses go through
whitelist serializers and never contain restricted fields; never weaken security or tests to make something pass.

## 6. Frontend conventions
- Pages in `src/pages`, shared UI in `src/components/ui` (`Button`, `Card`, `Badge`, `Field`, `Alert`, `Spinner`) and
  `components/ui/states.tsx` (`EmptyState`, `ErrorState`, `AccessDenied`, `NotFoundState`).
- Data loading with `useAsync` and `api()` (`lib/api.ts`, throws `ApiError`). Every data page needs loading, empty,
  error and access-denied states.
- Routes in `App.tsx`; guards `RequireAuth` / `RequireRole`. Public-but-adaptive pages sit under `AdaptiveLayout`.
- Design: dark-first, professional, minimal. Palette (taken from the **4HUB logo**; defined once in `apps/web/src/styles/tokens.css`):
  bg `#0A0F23`, surface `#10172E`, surface-2 `#172040`, border `#232D4D`, primary accent **sky blue** `#38B6FF` (links, primary buttons, focus, "HUB" in the logo),
  second accent **coral** `#F0737B` (the logo's "4", the selected menu item, tabs, the recommended plan), logo arrow **periwinkle** `#AAC5F4`,
  positive `#34D399`, negative `#F87171`, text `#F8FAFC`, muted `#94A3B8`. Text on a sky-blue or coral fill is `--accent-ink`.
  No gambling-style visuals, glow effects or gratuitous animation. Use the CSS variables, never hard-coded colours (a test fails if the brand hex values or the retired teal/lime
  appear outside `tokens.css`). **Coral is for emphasis only, never for buttons or numbers**: it is close to the red used for losses, so calls to action are sky blue (`btn-cta`).
  **Design history:** the owner asked for the logo and colours to change *alone*; the layout, grouped header, video-ready hero and all features are as built in Prompt 9. An attempt to
  go back to the original teal "4" tile and the flat header was rejected: do not revert those again.
- Must be usable at mobile widths (touch targets ≥ 44px, wrapping grids, no horizontal page scroll).

## 7. Testing
From the repo root: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` (`npm run check` runs all).
Focused: `npx vitest run test/<file>.test.ts` inside `apps/api` or `apps/web`. Add regression tests for new behaviour;
run focused tests first, then the full suite once at the end. Report real results only.

## 8. Workflow
- Implement only the requested task; no future-task work, no unrelated refactors, no duplicate functionality.
- If the requested functionality already exists, verify and report instead of rebuilding.
- Update `README.md` and this file when architecture or conventions change.
- Keep responses concise; avoid repeated test runs and unnecessary tooling.

## 9. Git and delivery
The owner manages Git locally. Do NOT initialise repositories, commit, push, branch, merge, reset, or change remote
settings or GitHub permissions. Deliver changed files or a complete project ZIP (excluding `node_modules`, `.git`).
End each task with exactly ONE professional one-line commit message and stop; do not begin the next task.

## 10. Feature notes

### Community rooms (Prompt 4A)
- Table `community_rooms` (migration 004). Categories: `general_discussion`, `trading_discussion`, `market_analysis`,
  `premium_community`. Access: `public` | `premium`. Invariant: category `premium_community` requires access `premium`
  (validated in the API and enforced by a DB check constraint).
- Public metadata (name, description, category, access) is visible to everyone; `guidelines` is member-only content and is
  returned only to viewers who may enter the room. Premium rooms require `can(user, 'premium_community')`.
- Archived rooms are hidden from everyone except staff. Slugs are immutable. No delete endpoint.
- Staff (moderator + admin) manage rooms under `/api/staff/rooms`; members use `/api/rooms`. Management actions are audited
  (`room.created`, `room.updated`, `room.archived`, `room.restored`).
- Out of scope until requested: messages/chat, notifications, moderation workflows, room membership.

### Community messaging (Prompt 4B)
- Table `room_messages` (migration 005): `seq` is a global increasing cursor used for pagination (`before`), deletes are soft
  (content wiped, tombstone kept), `client_id` makes retried sends idempotent.
- Authorization: `authorizeRoom()` in `routes/messages.ts` is the single check for all chat endpoints; it reuses `canEnterRoom`
  (rooms/serialize.ts), which defers to `can()`. Never add a second access rule for chat. Messaging requires a signed-in user.
- Permissions: only the author edits; the author or staff (moderator/admin) deletes; staff deletes of others are audited.
- Real time = Server-Sent Events (`GET /api/rooms/:slug/stream`) fed by the in-process `ChatHub`. Single API instance only
  (see README to scale). Use Fastify's `preClose` hook (not `onClose`) to end open streams on shutdown.
- Message text is plain text: sanitised on write (`chat/sanitize.ts`), never HTML-escaped on the server, and rendered only as a React
  text node. Never use `dangerouslySetInnerHTML` or auto-link message content.
- Rate limits are in-memory per user (`chat/limiter.ts`, injected clock); configurable via `CHAT_*` env vars in `config.ts`.
- Out of scope until requested: notifications, reports/mutes/bans, attachments, reactions, typing indicators, read receipts.

### Community moderation (Prompt 4C)
- Tables (migration 006): `message_reports` (with an immutable content snapshot), `user_restrictions`, and `hidden_at/hidden_by/
  moderation_reason` on `room_messages`. Nothing is ever deleted: reports are closed, restrictions are lifted, audit rows stay.
- Who may do what lives in `moderation/rank.ts` (moderators act on members, admins on moderators and members, nobody on admins or
  themselves; admins may close reports about each other). Never re-implement these rules in a route.
- Restrictions: loaded per request next to the entitlement (`req.user.restrictions`). A suspension is enforced once, in the auth
  plugin; a mute in the shared `authorizeRoom()` (`chat/access.ts`, mode `write`). Do not add per-route checks.
- Content a moderator hid or removed must never reach other members: use `serializeMessage(m, viewer)`; the reason is only for the
  author and staff, and live events (broadcast) never carry it.
- Every moderation write goes through `withTransaction` with an `audit()` entry in the same transaction.
- Staff-facing pages: `/staff/moderation` (queue) and the restriction controls on `/admin`. Restriction UI is admin-only on screen
  and on the server. Success feedback is shown by the page (lists reload and remount their rows).
- Out of scope until requested: notifications, appeals, automated filtering, bulk actions.

### Notifications (Prompt 4D)
- Tables (migration 007): `notifications` (`seq` cursor, `dedupe_key`, unique `(user_id, dedupe_key)`) and `announcements`.
- **Business code never creates notifications.** It announces a domain event after commit (`app.events.emit(...)`, types in
  `src/events.ts`; inside a transaction collect events and emit them after it returns, as `BillingService` does). Only
  `notifications/handlers.ts` maps events to notifications, and wording lives in `notifications/templates.ts`.
- Every handler must be idempotent: give each notification a dedupe key built from the real-world event, never from a timestamp of
  "now" alone. Do not use `RETURNING` to detect a duplicate (pg-mem differs from PostgreSQL); use the pre-check + `23505` pattern or
  count stored rows.
- Notification text must contain only what a signal's public (locked) view shows. Never copy premium update text, entry, stops or
  targets into a notification. Do not put internal reasons (admin reasons, provider failure codes) in user-facing text.
- Premium audiences: ask `BillingService.entitlementsForUsers()` and apply `can()`. `subscriptionState()`/`buildEntitlement()` may
  only be called from the billing layer (a test enforces it), so notifications go through `BillingService`.
- Members reach notifications only through `/api/notifications`, always scoped to the session user's id. Never add a user-id parameter.
- The expiry sweep (`sweepSubscriptions`) is the only background job and is justified by calendar-driven lapse. Keep it idempotent.
- Preferences: `newSignals`, `signalUpdates`, `announcements` apply to signal and announcement notices only; payment, subscription
  and moderation notices are always sent.
- Out of scope until requested: email/SMS/push notifications, per-channel preferences, retention clean-up.

### Notification center and preferences (Prompt 4E)
- Pages: `pages/Notifications.tsx` (`/notifications`), `pages/NotificationPreferences.tsx` (`/notifications/preferences`). No backend was
  added: the UI uses `/api/notifications*` and `PATCH /api/me` only, and never sends or accepts a user id.
- The unread count lives in `NotificationsProvider` (mounted inside `App`, below the suspension check). Show it only through
  `<UnreadBadge />`; update it from API responses with `apply()` rather than refetching. It is keyed to the signed-in user.
- Navigation badge text must keep a real space between the hidden badge and the screen-reader text (`UnreadBadge`), or the
  accessible name runs the words together.
- Preferences: only the three kinds the server applies are switchable; payment, subscription and community notices are "always on".
  Do not add a toggle for a kind the backend does not honour. The Profile form must not send `notificationPrefs`.
- Lists use a cursor ("Load more" with `nextBefore`), never page numbers. Unread state is labelled in text, not only by colour.
- No animations or transitions in the notification interface (a test checks the stylesheet); use existing design tokens only.
- Responsive behaviour is verified at the stylesheet level (jsdom does no layout): phones stack items and use 44px touch targets,
  category filters scroll inside their own container, and the header bell shows its label only in the mobile menu.

### Marketplace catalogue (Prompt 5A)
- Tables (migration 008): `marketplace_products` (status draft/published/archived, free/paid with a check constraint tying price to pricing)
  and `marketplace_product_images` (random storage keys, `position` 0 = cover, per-image `alt_text`).
- **Keep the catalogue separate from purchasing.** Purchases, files and downloads live in their own modules (`marketplace/purchase*.ts`,
  `routes/marketplacePurchases.ts`, `routes/marketplaceFiles.ts`); `routes/marketplace.ts` stays read-only. A test asserts no order/cart
  tables or catalogue-level purchase endpoints exist.
- Visibility is decided in one place per surface (`loadVisible` in `routes/marketplace.ts` for the public, `requireRole('admin')` for
  management). Never return a draft or archived listing, or its images, to a non-administrator.
- All listings use one currency (`MARKETPLACE_CURRENCY`); the product row also stores it for the future purchase feature. Do not mix currencies
  in sorting or price filtering.
- Search text must stay literal: terms go through `searchTerms()` (wildcards removed) and into parameterised `LIKE`. Do not rely on `LIKE`
  escaping: pg-mem ignores backslash escapes, so it would behave differently in tests and production. `strpos` is not available in pg-mem.
- Images follow the signal-image rules: type from the bytes (`sniffImage`), all-or-nothing batches that clean up files and rows, a
  published listing always keeps one image. Descriptions and alt text are plain text; the UI never uses `dangerouslySetInnerHTML`.
- Prices are typed in major units in the UI and sent as integer minor units; free listings send no price.
- The header menu collapses below **1100px** (`.menu-toggle`, `.nav-text`; both blocks share that breakpoint). The signed-in nav, with Markets, needs about 1060px, and more for admins. If the header gains another link, re-measure it at 1024px (Prompt 8 found it overflowing).
- Test helper note: `upload(ctx, id, files, cookie)` uses `null` for "no session"; `undefined` would trigger the default parameter and
  silently use the administrator.
- Out of scope until requested: purchases, licences, downloads, reviews, publisher self-service, image metadata stripping.

### Marketplace purchases and protected downloads (Prompt 5B)
- Migration 009: `payments.product_id` (nullable `plan_id`, check that one is set), `marketplace_product_files`, `marketplace_purchases`, `marketplace_downloads`.
- **One payment system.** Product payments are `payments` rows; start them only through `BillingService.beginPayment()`. Never add a second
  webhook, verification or refund path. Billing tells the marketplace what happened through `ProductSettlement` (`billing/settlement.ts`) inside the
  payment's transaction. Plan-only code paths must guard on `product_id` (see `applyEvent`, `recordRefund`, `grantFromPayment`).
- **One entitlement rule:** `findEntitlement()` (`marketplace/purchaseRepo.ts`) = `completed` and not revoked. Downloads go through
  `MarketplacePurchases.authorizeDownload()` only. Never grant access from a frontend message, a payment `pending` state or a role.
- Price, availability and ownership are always read server-side; purchase bodies are strict (no price, status or ids). A product is purchasable
  only when published, `available` and it has at least one file.
- Files: private storage under random keys, no public URL, never return keys/paths/checksums to buyers (`purchaseSerialize.ts`). Uploads are
  allow-listed and byte-inspected in `marketplace/fileRules.ts`; extend the list there (and its tests) rather than loosening checks. Download
  responses are always `application/octet-stream` attachments.
- A full refund revokes the purchase (`refunded`, `revoked_at`, `entitlement_key` cleared); a second payment for an owned product completes but
  grants nothing extra and is audited as `marketplace.purchase.duplicate_payment`.
- Every purchase/file change writes `audit()` in the same transaction where one exists. Download history is `marketplace_downloads` (also the daily limit).
- Test helpers: `test/marketplace-purchase-helpers.ts` (`forSale`, `buyAndPay`, `startBuy`, `settle`, `download`, `zip`). Concurrency tests run on pg-mem
  (single-threaded) and prove the logic, not PostgreSQL row locking; the guarantees rest on unique constraints and guarded transitions.
- Payment notifications reuse the existing payment templates (the product name takes the plan name's place).
- Out of scope until requested: licences/keys, product versions and update delivery, malware scanning, streaming/object storage, reviews, admin revoke screen.

### Marketplace licensing (Prompt 5C)
- Migration 010: `marketplace_licenses` (unique `license_key`, unique `purchase_id`, status check, `reason_code` fixed vocabulary, admin-only `status_note`).
- **Issue licences only through `MarketplaceLicenses.issueForPurchase()`**, inside the transaction that grants the entitlement. It enforces "completed, not
  revoked, holds the entitlement key". Never create a licence from a request, a webhook payload or a client-supplied status.
- **One status rule:** `effectiveStatus()` in `licenseService.ts`. Validation, the member list and the admin list must all use it; do not re-derive status elsewhere.
- Validation is public and must stay boring: strict body, same answer for unknown/malformed/wrong-product keys, no ids/emails/purchase data, `Cache-Control: no-store`,
  rate limited. Do not add fields to its response without a licensing reason. Refusal audits are throttled to one per licence per hour.
- Member responses never include administrator notes, purchase/payment/user ids. Admin actions need a note, are idempotent, audited, and `revoked` is terminal.
- Refunds revoke licences via `PurchaseSettlement.refunded`; do not add a second revocation path.
- Tests: `test/marketplace-licenses.test.ts` (API), `src/test/licenses-ui.test.tsx` (web). Reuse `owner()`-style setup built from `forSale`/`buyAndPay`.
- Out of scope until requested: broker/machine binding, activation limits, renewals/subscription-style expiry, notifications about licence changes, product versions, reviews.

### Marketplace versions and reviews (Prompt 5D)
- Migration 011: `marketplace_versions`, `marketplace_product_files.version_id` (null = the product's own files, 5B behaviour), `marketplace_reviews`.
- **Release files are product files.** Always go through `uploads.ts` (`receiveFiles`) and `fileRules.ts`; never add a second upload or storage path. `listFiles` returns only
  the product's own files; use `listVersionFiles`, `listCurrentFilesForProducts` or `countFilesForProducts` (own files + published versions) deliberately.
- **Downloads have one gate:** `MarketplacePurchases.authorizeDownload` (purchase, then licence via `allowsDownload`, then daily limit) plus the version-status check in the download
  route. Do not add another download path. Drafts are invisible to buyers; withdrawn releases are explained, not served.
- **Version lifecycle lives in `versionService.ts`** (draft -> published <-> withdrawn; published = number/date/files frozen). Superseded is derived, never stored.
  `syncProductVersion` keeps the listing's `version` equal to the latest published release.
- **Reviews:** eligibility comes only from `findEntitlement` (never from a request); one per member and product (unique constraint); a review counts only while `published`
  and its purchase is valid (`COUNTS` in `reviewRepo.ts`), and ratings are computed live in `summarize()`, never stored. Text is plain and rendered as text. Moderated reviews are locked from author edits.
- Staff review moderation uses `/api/staff/marketplace/reviews` (moderator + admin). Admin-only: version management. All actions need a note, are idempotent and audited.
- Tests: `marketplace-versions.test.ts`, `marketplace-reviews.test.ts` (API); `versions-reviews-ui.test.tsx` (web). The web harness serves empty `/versions` and `/reviews` replies by default.
- Out of scope until requested: performance analytics/track records, ratings on catalogue cards, author deletion of reviews, reader reports, notifications for releases/moderation.

### Signal lifecycle and track record (Prompt 5E)
- Migration 012 extends `signals` (`entry_reached_at`, `result_at`, results `closed_manual` and `expired`) and `signal_updates` (kinds `entry_reached`, `outcome_corrected`). The inline CHECK constraints are replaced by named ones;
  the migration drops both the PostgreSQL and the pg-mem auto-names with `IF EXISTS`. Follow that pattern for any future change to an inline check, and never edit an applied migration.
- **No draft state, on purpose:** publishing is creation (feed, notifications, premium gating all hang off it). Do not add drafts without a deliberate redesign. Because of that, **a signal cannot be published without a chart image** (Prompt 9): `POST /api/admin/signals` is multipart (`data` = the signal as JSON, plus 1-5 `image` files), everything is validated before anything is stored, and the signal, its first history entry and its images are written in one transaction (files are removed if it fails). A JSON-only request answers 400 `IMAGE_REQUIRED`. The last image of a signal cannot be deleted (409); add the replacement first. Signals published before the rule that have no image stay readable, show a notice to admins and can have one added via `POST /:id/images`.
- **Reactions** (Prompt 9) are exactly `disappointed` 😢, `trophy` 🏆, `fire` 🔥, `nervous` 😬 and `strong` 💪: one per member per signal (an atomic upsert on `(signal_id, user_id)`), same access rule as the signal, and never part of a result or the track record. Migration 016 converted old data: `target` became `trophy` and `like` became `strong`.
- **Outcome rules are in `signals/lifecycle.ts`; metric rules are in `signals/performance.ts` (`METHODOLOGY`, `classify`, `count`, `summarize`).** The page, the API and the docs must all use these; do not compute performance anywhere else.
  If a metric rule changes, bump `METHODOLOGY.version` and update README and the tests that hard-code expected numbers.
- Never count a signal with no recorded outcome as a win or a loss. Never add profit, return or pip totals: the data does not support them. Never hide or shrink losses in the UI; every outcome has equal weight. The win rate is withheld below `MIN_SCORED`.
- Outcome writes are admin-only, idempotent and race-safe (`updateSignalIf` guards). Corrections need a reason and are visible in the history and marked in the ledger. Server-generated times are clamped with `stampFor` (never before publication); only
  comparisons against `created_at` get the 60 s skew tolerance. A published signal's levels are never rewritten; originals are recovered by `originalLevels` from the audit history.
- The public ledger uses the same whitelist as the feed (`canViewFull`): never add entry, stop, targets, analysis, images or pips for locked signals.
- Tests: `signal-lifecycle.test.ts`, `signal-performance-unit.test.ts`, `signal-performance.test.ts` (API; the seeded dataset's expected numbers are worked out in the file's comment), `performance-ui.test.tsx` (web).
- Out of scope until requested: automated trading, broker connections, copy trading, profit/return reporting, strategy tagging, price-feed-based outcome detection, automatic expiry, notifications for lifecycle events.

### Admin dashboard and platform management (Prompt 6A)
- Migration 013 adds only audit-log indexes (time, actor, action). No new tables: the dashboard reads existing modules and never duplicates them.
- **Read-only administration views live in `routes/adminPlatform.ts`** (all `requireRole('admin')`, mounted at `/api/admin`): `GET /dashboard` (real counts), `/users/:id`, `/subscriptions`, `/marketplace/purchases`, `/audit-logs`.
  Every list is paginated (`limit` 1-100, `offset` capped) with Zod-validated filters; search words go through `searchTerms()` into parameterised `LIKE` (literal text). New admin endpoints must follow this and be added to the tests in `admin-dashboard.test.ts`.
- **Writes stay in their own modules** (billing, moderation, marketplace, licences, notifications). The dashboard links to them; do not add a second write path. Subscription status in lists is derived by `subscriptionState()`; purchase `entitled` mirrors `findEntitlement()` (completed and not revoked).
- **Role changes** (`PATCH /admin/users/:id/role`): admin-only, strict body `{ role, reason? }`, never your own role, written with an `user.role_changed` audit entry (from, to, reason) in the same transaction; a no-op writes nothing. The dashboard UI always asks for confirmation and a reason.
- **Audit viewer** is read-only (no write endpoint). `admin/redact.ts` masks keys that look like secrets, tokens, hashes, keys, storage paths or phone numbers at any depth; extend its pattern rather than bypassing it. Signal outcomes are NOT in `audit_log` (they keep their own public history in `signal_updates`).
- **Frontend:** hub at `/admin` (section cards with live counts, an explicit "Not available yet" list), pages `AdminUsers`/`AdminUserView`, `AdminLists` (subscriptions, purchases, audit), `AdminAnnouncements`, shared `components/admin/parts.tsx` (`Pager`, `FilterBar`, `ConfirmPanel`). Only include a dashboard section when its backend exists; show what is missing instead of fake data.
- Existing pages are reused through links (billing, plans, licences, marketplace listings, rooms, moderation, reviews). The admin sidebar group lives in `DashboardLayout`.
- Tests: `admin-dashboard.test.ts` (API), `admin-dashboard-ui.test.tsx` (web).
- Out of scope until requested: bulk actions, message browser, notification delivery log, audit export, signal actions in the audit log, session revocation on role change.

### Platform analytics (Prompt 6B)
- **No migration and no new tables.** Reports read existing records only. Time indexes were NOT added in 6B (no measurement then; 6D later measured and added `room_messages (created_at)` in migration 014, see the 6D notes), and `pg-mem` (the test database) returns wrong results for some range queries (`is not null` or `count(distinct)` plus a range) once an index exists on the time column. If an index is ever added, run the whole suite and check the analytics tests specifically.
- **Endpoints** (`routes/adminAnalytics.ts`, admin-only, `GET /api/admin/analytics/{users,revenue,signals,marketplace,community}`), logic in `src/analytics/`: `range.ts` (one date rule), `series.ts` (bucketed counts), `definitions.ts` (metric definitions, returned with each report and shown in the UI), one module per category. Responses are `Cache-Control: private, no-store`; no cache was added (infrequent admin reads where stale revenue is worse than slow).
- **Date rule (all reports):** UTC calendar days, `from` and `to` both included in full, default last 30 days ending today, at most 366 days, never in the future (400). `interval` is `day` (max 92 days) or `month` (first/last month clipped to the range). Buckets are computed as exact UTC edges in code and applied with one `CASE` in SQL, so there are no date functions (not portable to pg-mem) and nothing large is loaded. Empty buckets are zero-filled (zero means "no records").
- **Revenue** = payments with a succeeded-family status (`succeeded`, `partially_refunded`, `refunded`) AND `paid_at` in range. Both rules are tested independently. Refunds are attributed to the payment's original paid date (cohort basis, the same as the billing summary). Currencies are never summed. Payment attempts (failed/cancelled/pending) are counted by `created_at` and are never revenue. One payment is one row, so repeated provider events cannot add revenue.
- **Subscription states** come from `billing/stats.ts` `subscriberCounts()`, shared with the billing summary, so both always agree. Analytics code must not call `subscriptionState()` directly (a test enforces that).
- **Signals reuse the public methodology unchanged** (`loadEvaluations`, `summarize`, `groupBy`); a test asserts the admin summary equals `/api/performance` for the same filters. Strategy is reported as unavailable (signals have no strategy field). The signal selection is loaded once per request (existing design); revisit with SQL aggregation if signal volume grows by orders of magnitude, keeping a test that pins equivalence.
- **Active users** = distinct people with a recorded action (message, signal view/comment/reaction/save, purchase, download, review, report) in a 1/7/30-day window ending at the range end. Logins are not recorded durably, so this is a lower bound. Add new activity tables to `ACTIVITY` in `analytics/users.ts`.
- **Privacy:** aggregates only. No emails, names, payment references or file details appear in any report (tested). Product and room names appear only in top-N tables (max 10).
- **Frontend:** `/admin/analytics` (`AdminAnalytics.tsx`, tabs via `?tab=`), `components/admin/charts.tsx` (library-free stacked bar chart with a table alternative), `lib/analytics.ts` (types and the same range checks as the server). Win rate is withheld until the methodology says the sample is sufficient.
- Tests: `admin-analytics.test.ts` (API), `admin-analytics-ui.test.tsx` (web).
- Out of scope until requested: exports/CSV, saved reports, cohort or retention analysis, scheduled reports, comparison with a previous period, strategy-level signal performance.

### Security audit rules (Prompt 6C)
- **Logs:** never log credentials. Request URLs go through `lib/logging.ts` (`redactUrl`), which masks token/secret/key/signature/password/code/session query values. Provider callbacks that authenticate via the URL (M-Pesa) rely on this.
- **Reset links:** a successful reset, or a password change from `/me/password`, burns every outstanding reset token of that user (`invalidateResetTokens`). Do not invalidate older links when a *new* one is requested (that would let anyone block a user's reset).
- **Staff rank on content:** every route that removes another member's content must check `canModerateContentOf` (`moderation/rank.ts`), including plain delete. Signal-comment deletion by any staff is intentional but writes no `audit_log` row (`deleted_by` only).
- **Rejected webhooks:** logged every time, audited at most once per provider per minute (anonymous callers must not grow the audit table).
- **Route guards:** `test/security-audit.test.ts` sweeps every registered route. A new endpoint must either be guarded (401 for visitors; 403 for members under `/api/admin|staff|moderation`) or be added deliberately to `PUBLIC_ROUTES` in that test.
- **Deployment:** set `NODE_ENV=production` (secure cookies, mock provider refused, no token logging); set `trustProxy` to the real proxy hops; serve the SPA with CSP and `Referrer-Policy: no-referrer`; run `npm audit` periodically.
- **Known, accepted for now:** register reveals existing emails (409); login throttling is per IP only; expired sessions/reset tokens are not purged; chat limiter/hub are single-instance.

### Performance (Prompt 6D)
- **Measure first.** `apps/api/scripts/perf-benchmark.ts` runs the real app against a real PostgreSQL that already holds data and prints median/p95 latency, database round trips and response size per endpoint (GET only; `BENCH_ONLY`, `BENCH_RUNS`, `BENCH_DB_LATENCY_MS`). `pg-mem` is for correctness, never for timings. Seed a scratch database, never production. Check the plan (`EXPLAIN ANALYZE`) and the statement log (`log_min_duration_statement`) before adding anything.
- **Seed realistically before concluding.** A first message-page measurement looked slow only because the seed made `seq` unrelated to time; with production-shaped data the planner used `room_messages_room_seq_idx` correctly and nothing needed fixing.
- **Migration 014** adds `room_messages (created_at)`, `payments (created_at, id)`, `marketplace_purchases (created_at, id)`, each measured (35-100 ms scans and sorts -> 0.2-45 ms). `room_messages.hidden_at` was deliberately NOT indexed (almost all NULL: it would tax every chat insert; a partial index would fix that but `pg-mem` cannot run partial indexes). On a large live table `create index` blocks writes while it runs: apply during low traffic, or create the index with `CONCURRENTLY` by hand first (the runner uses a transaction, where that is not allowed).
- **Public track record cache** (`signals/performanceCache.ts`, used only by `routes/performance.ts`): one snapshot per application instance of every evaluated signal, shared by all viewers. It is validated on EVERY request by a fingerprint (count and newest `updated_at` of `signals`, count and newest `created_at` of `signal_updates`, about 3 ms) and by a 60 s maximum age, so no write path (including `entry_reached` and `outcome_corrected`, which emit no domain event) can leave it stale. Filters are applied in memory by `selectEvaluations` (a test proves it equals the SQL selection); finished reports are memoised per snapshot (max 64). It stores no free text (analysis/teaser are dropped) and no per-viewer data: premium detail is still decided per request by `canViewFull`. Never mutate snapshot arrays/objects. A new write path to signals must bump `updated_at` or insert a `signal_updates` row. `generatedAt` is the snapshot build time.
- **Not cached on purpose:** admin analytics (`no-store`, stale revenue is worse than slow), anything per user, entitlement/subscription state (read on every request), payments, downloads, licences.
- **Auth hook** loads restrictions and entitlement concurrently (they depend only on the user id): one sequential round trip fewer per authenticated request (about 1.2 ms saved at 1.5 ms latency).
- **Marketplace analytics** reads downloads and ratings of the top products with two grouped queries instead of two per product (31 -> 13 statements; 70 -> 44 ms at 1.5 ms latency).
- **Frontend:** only landing, sign-in, pricing and the signals pages are in the entry bundle; every other page is `lazy()` in `App.tsx` and loads inside `RoutedContent` (Suspense plus an error boundary that resets on navigation, so a failed download or a redeploy never blanks the app). New pages should be lazy unless they are on the first-visit path. Entry bundle 530.7 kB -> 258.1 kB (gzip 145.7 -> 79.2 kB; first load including the preloaded shared chunk 96 kB gzip).
- Tests: `performance-optimization.test.ts` (API: filter equivalence, freshness after publish/close/correct/entry, one load for a burst, age limit, no premium leakage through the shared snapshot, batching keeps results), `lazy-routes.test.tsx` (web).
- Remaining and known: admin audit log `count(*)` over the whole table (about 23 ms at 300k rows); admin user search `like '%x%'` (about 22 ms at 20k users; needs `pg_trgm`); analytics windows scan about 15% of 400k messages (about 150 ms; they could share one pass); `analytics.users` active-user union scans `signal_views`/`signal_comments`/etc. (no time indexes there on purpose: write-heavy tables); the snapshot is one copy per API instance.

### Release QA and deployment (Prompt 6E)
- **Deployment guide:** `docs/DEPLOYMENT.md` (Render in Frankfurt recommended, generic host steps, backups, limitations). Keep it in step with scripts and `.env.example` (a test enforces the latter).
- **Commands (verified from a clean checkout):** `npm ci --include=dev` (needed when NODE_ENV=production, or the dev tools are skipped and the build fails) -> `npm run build` -> `npm run migrate` (needs only DATABASE_URL) -> `npm start` -> `npm run smoke -- <https url>` (read-only, 14 checks, safe on production). `npm run seed:admin` also needs only DATABASE_URL plus ADMIN_EMAIL/ADMIN_PASSWORD.
- **One origin:** the web app calls a relative `/api`. When `WEB_DIST_DIR` is set, `plugins/web.ts` serves `apps/web/dist` from the API (hashed `/assets/*` immutable, everything else `no-cache`, client routes get `index.html`, missing files and unknown `/api/*` stay JSON 404). Static files and the app shell must NOT pass through the session hook (it ignores every non-`/api/` URL), the rate limiter (the plugin is registered before it) or the suspension check (a suspended member still needs the app to see why). Never serve the web app by adding routes after the auth plugin.
- **Production refuses to start** (config.ts) with: `mock` provider, a provider without credentials, a short M-Pesa callback token, any of WEB_ORIGIN / WEB_PUBLIC_URL / API_PUBLIC_URL not https or pointing at localhost. `/api/health` runs `select 1` (3 s limit) and answers 503 `{status:'unavailable'}` without detail when the database is down.
- **Real-browser QA** (not jsdom) found two layout defects jsdom cannot see. (1) Visually hidden (`.sr-only`, absolute) text must always sit inside a positioned box or it escapes and makes the whole page scroll sideways. That was the old phone `.sidenav` strip; since Prompt 8 the sidebar itself is positioned (sticky, or a fixed drawer on phones) and each link is `position: relative`. `responsive-layout.test.ts` pins this. (2) Check any new horizontally scrolling container for absolutely positioned descendants. To repeat the sweep: run the server with `WEB_DIST_DIR`, then drive Chromium over every route at 1440/768/390/360 px checking `scrollWidth`, page errors, CSP violations and unlabelled fields.
- **Known limitations** are listed in `docs/DEPLOYMENT.md` section 7 (no password-reset email, live payment credentials untested, registration reveals existing emails, no session purge, single instance + local disk, 36 px buttons on phones, placeholder dashboard card, legal review, basic monitoring).

### Resources and training (Prompt 7)
- **Data:** migration 015 (`resources`, `training_requests`). Text lengths are enforced by the API schemas (`resources/schemas.ts`), not the database: `pg-mem` has neither `length()` nor `char_length()` in CHECK constraints (use enumerations/ranges/`<> ''` only).
- **Routes:** public `GET /api/resources` (published only, `Cache-Control: public, max-age=30`), public `POST /api/training-requests` (rate limited by `TRAINING_REQUESTS_PER_HOUR`); administrator only: `/api/admin/resources` (list/create/patch/delete) and `/api/admin/training-requests` (list/patch status). Both public routes are in `PUBLIC_ROUTES` of `security-audit.test.ts`; any new public route must be added there deliberately.
- **YouTube safety rules (do not relax):** only the 11-character video id is stored (`resources/youtube.ts`, mirrored in `apps/web/src/lib/youtube.ts`, both tested with hostile inputs: other hosts, `youtube.com.evil.example`, `javascript:`, credentials in the URL, playlists). Watch, player and preview addresses are always built from the id, on the server and again in the browser; nothing typed by an administrator is ever used as an address.
- **Security policy:** helmet's default plus exactly `img-src https://i.ytimg.com`, `frame-src https://www.youtube-nocookie.com https://www.tradingview-widget.com https://widgets.tradingview-widget.com` and `script-src 'self' https://widgets.tradingview-widget.com` (tested; the last two are the TradingView chart, see Prompt 8). The player iframe must keep `referrerPolicy="strict-origin-when-cross-origin"`: the site sends `Referrer-Policy: no-referrer`, and YouTube refuses to play an embed that does not say which site embeds it. The player loads only after the visitor presses play.
- **Training requests are personal data:** administrators only; audit rows record the new status only, never name, email or phone (tested). The anti-spam field (`website`) must stay hidden from people and screen readers (`.hp-field`, `aria-hidden`, `tabIndex -1`).
- **Frontend spacing (found by real-browser QA):** `.page` must set only vertical padding (`padding-block`); the old shorthand reset `.container`'s side padding to 0, so every `container page` page touched the screen edge on phones. The shared pages (signals, marketplace, community, resources) are wrapped in `VisitorContainer` for visitors only (members get the container from their layout). Pricing and Performance bring their own container and are deliberately not wrapped. Check margins (heading 16 px from the edge at 360 px), not only overflow.
- **Known gaps:** administrators are not notified of a new training request (they must open the page; `newCount` is shown there); no email is sent to the requester either.

### Homepage, dashboard shell, registration and TradingView (Prompt 8)
- **Icons:** the repo has no icon library and none was added. `components/ui/Icon.tsx` is a small inline-SVG set (decorative, `aria-hidden`; the control always carries its own text or `aria-label`). Add icons there.
- **Password fields:** use `PasswordField` (in `components/ui`) for every password input. It owns its show/hide state, changes only the input `type` (the value is never touched) and its button is a real `type="button"` labelled "Show/Hide <label>". Registration has a confirm-password field; the server also checks `confirmPassword` when a client sends it (optional, so older clients still work) and returns the error under `details.confirmPassword`. The only server password rule remains 10-128 characters, and the form says only that.
- **Dashboard navigation** is data in `components/layout/navConfig.ts` (groups, items, account items) rendered by `DashboardNav`. Every item must be a real route (`dashboard-nav.test.tsx` reads `App.tsx` to enforce it). Groups start open; a group the person folds stays folded (persisted in `localStorage`, with the compact-sidebar choice) but opens when they arrive on a page inside it. Account links (Profile, Settings, Notification preferences, Billing, Upgrade, Log out) live in the account menu at the bottom of the sidebar. Layouts: full sidebar from 1024px (optional compact rail), icon rail 768-1023px, off-canvas drawer below 768px (opened by `.dash-bar`, closes on navigation and Escape, focus returns to the button). The `/dashboard` route and the pages in `AdaptiveLayout` are different route parents, so the sidebar **remounts** between them: keep any state that must survive in storage, not in component state.
- **TradingView** (`lib/tradingview.ts`, `components/markets/TradingViewChart.tsx`, `pages/Markets.tsx`): the official **Advanced Chart web component** (`<tv-advanced-chart>`, script `https://widgets.tradingview-widget.com/w/en/tv-advanced-chart.js`), no API key. The script is injected once per page by a constant URL (nothing user-supplied reaches markup), the symbol and interval are attributes changed in place, and only symbols and intervals from the allow-lists in `lib/tradingview.ts` reach the widget (the `/markets` query string is validated against them). Pages that are public or heavy (homepage, dashboard) pass `deferUntilVisible`, so TradingView is not contacted until the chart scrolls near the screen. Failure (blocked, offline, 20 s timeout) shows a message with retry; a CSP violation naming TradingView is caught and reported with the directive. Attribution and the "analysis only, no trading" note always render. It is a charting feature: never describe it as 4HUB data, broker connectivity or order execution.
- **CSP:** the chart needs `script-src` for the widget host and `frame-src` for the widget hosts (see Release QA above). The widget renders in an iframe, so its own network traffic is not governed by our policy. If TradingView ever changes hosts, the in-app fallback logs `[4HUB] Content-Security-Policy blocked TradingView: <directive> -> <uri>`; add only the origin it names.
- **Homepage** (`pages/Landing.tsx`) stays in the main bundle (a test pins it). Every list on it comes from a public endpoint (`/signals?limit=3`, `/resources`, `/rooms`, `/marketplace/products?limit=3`, `/billing/plans`); if a request fails or is empty the section keeps its text and link and shows no invented content. No statistics, testimonials or performance claims. The hero picture is an illustration with no figures.
- **Dashboard home** (`pages/Dashboards.tsx`, `components/dashboard/HomeWidgets.tsx`) shows only what exists: quick access, a market chart preview, latest signals (locked previews follow the existing rules), account/membership, recent resources, community rooms and the member's bots. The old placeholder "Your content" card was removed.
- **Real-browser check done for this task** (Chromium, production build, API mocked): 1440/1024/768/390/360 px on the homepage, register, dashboard, markets and signals; no horizontal overflow; drawer, rail, compact toggle, password toggles and chart fallback driven by hand. The live TradingView widget could **not** be loaded from the build sandbox (no route to TradingView), so before release open `/markets` in a normal browser with DevTools open and confirm the chart draws and the console shows no `Content-Security-Policy` violation.

### Brand, public navigation, short plans and the trading journal (Prompt 9, logo and colours updated later)
- **Brand:** the product is **4Hub Trading Lab**. **The logo is the 4 mark (coral "4" whose diagonal is a periwinkle rising arrow) with HUB in sky blue beside it; "Trading Lab" is a separate small line of text underneath, not part of the logo** (`components/brand/Logo.tsx`; assets `public/logo-mark.svg`, `public/favicon.svg`). The "4" is the picture, so screen readers and copy/paste read "4Hub Trading Lab". Used in the header, footer, sign-in and register pages and the phone drawer. Wording is "Sign in" / "Sign out".
- **Public header:** short on purpose: a *Trading* disclosure menu (Signals, Markets, Track record), Resources, Marketplace, Community, Pricing, Sign in and Create account. It closes on Escape, outside click and navigation; below 1100px the groups show inline in the collapsed menu.
- **Homepage hero:** `HeroMedia` plays `/media/hero-1080.mp4` (muted, looping, inline, no audio) over a still SVG backdrop behind a readability overlay; skipped for reduced motion / Save-Data / a missing file / an autoplay refusal. **The Pexels clip has not been downloaded** (the build sandbox could not reach Pexels): run `scripts/prepare-hero-video.sh` (details in `docs/hero-video.md`) and *watch the clip before publishing*. Never commit a synthetic or placeholder video.
- **Plans:** migration 016 *adds* `premium_daily` (1 day) and `premium_weekly` (7 days) beside the existing plans; nothing existing was changed, so no subscription is affected. **Their prices (KES 200 and 700) are placeholders: confirm them at `/admin/plans` before relying on them** (monthly stays 1,500). Durations and prices come from the `plans` table; checkout is unchanged and still server-authoritative. The pricing page compares Daily / Weekly / Monthly and shows "Best value" on Monthly **only when its price per day is lower than every shorter plan**; all percentages are computed from the server prices (`bestValuePlan`, `cheaperPerDayPercent`). Quarterly and yearly remain under "Longer terms" with their saving against monthly. To retire any plan, deactivate it in `/admin/plans`: existing subscriptions keep working.
- **Journal** (`/journal`, `apps/api/src/routes/journal.ts`, `src/journal/*`, migration 017): entries, goals with progress history, trades and accounts, all scoped by `user_id` from the session (others' ids are 404; responses are `Cache-Control: private, no-store`). Calendar days are stored as `YYYY-MM-DD` **text**, not `date`, to avoid timezone shifts. Money is integer minor units. Performance is computed on the server from stored trades (`metrics.ts`, rules in `METHODOLOGY`): result = profit + commission + swap + fees; win rate = wins / (wins + losses); profit factor needs a win and a loss; currencies are never added together; open trades, deposits and withdrawals are excluded. **There is no MT5 connector** and no route accepts trades, P&L or credentials from a client; see `docs/journal-mt5.md` for the honest status and what a real integration needs. It sits in the Trading menu group as `Journal`, directly after Track record.
- **Tests added in Prompt 9:** `signal-publish-and-reactions`, `short-plans`, `journal` (API); `brand-and-header`, `signal-images-and-pricing`, `journal-ui` (web, with the shared `test/mockApi.tsx`).

### Error handling, publish safety, journal calendar and new logo (current; supersedes older notes on these)
- **Errors:** every API error is `{ error: { code, message, details?, requestId } }` and replies carry `X-Request-Id`. Infrastructure faults (storage, database, pending migration) are named in `errorMap.ts`; extend it rather than returning raw messages. The web client (`lib/api.ts`) adds "what failed" for server and network faults (`OPERATIONS`).
- **Start-up checks:** an unwritable `UPLOAD_DIR` or pending migrations are logged as errors.
- **Publishing:** the form sends `publishKey` (migration 018, unique), so retries never create a second signal.
- **Journal calendar:** `GET /api/journal/calendar?month=YYYY-MM`, UTC days; `pages/journal/Calendar.tsx`.
- **Logo:** `components/brand/Logo.tsx` follows the supplied artwork (hexagon mark, HUB over "Trading Lab"). Its colours are `--brand-navy/blue/coral/orange`; the UI palette is unchanged. This replaces the Prompt 9 "4 mark" description above.
- `brand-and-header.test.tsx` was updated to the current look (December 2026); it no longer describes the rejected teal design.

### 4HUB AI
- Code: `apps/api/src/ai/*`, `routes/ai.ts`, migration 019; web `pages/Ai.tsx`, `pages/AdminAiKnowledge.tsx`, `components/ai/*`. The browser never calls the model provider.
- **Entitlement:** `premium_ai` (in `billing/tiers.ts`; staff hold it). Chart and journal analysis require it. Allowances come from `AI_FREE_DAILY_LIMIT` / `AI_PREMIUM_DAILY_LIMIT`, reset 00:00 UTC.
- **Quota:** `ai_usage` rows with a unique `(user_id, day, slot)`; failed or refused calls are released and not charged; `(user_id, request_key)` makes retries idempotent.
- **Grounding:** Golden Bull rules only from published `ai_knowledge` documents (`/admin/ai-knowledge`); premium documents are filtered in SQL. Resources contribute title and description only. Never write strategy rules into prompts.
- Chart images are held in memory and never stored. Journal data is scoped to the session user. Never log prompts, replies or journal text. Every answer shows the disclaimer.
- Tests use a fake `AiProvider` via `buildApp({ ai })`; they never call a real model.
- Menu: the `Premium` badge puts that word on every dashboard page, so tests about a page's own wording must exclude menus.

### Owner changes, December 2026 (these replace earlier notes on the logo and on courses)
- **Logo:** the owner's artwork in `apps/web/public/logo.png` with "Trading Lab" beside it on one line (`components/brand/Logo.tsx`). Do not redraw it.
- **Overview** has a journal card (`components/dashboard/JournalWidget.tsx`) and a Journal quick-access tile.
- **Courses:** `courses` table and `resources.course_id` (migration 020). Public `/api/resources` returns `courses` and `resources`; a course shows only when published with a published video. Admin: Resources → Courses.
- Render go-live steps: `docs/RENDER_GO_LIVE.md`.

### Password-reset email
- `lib/mailer.ts`: Brevo HTTPS API when `BREVO_API_KEY` and `EMAIL_FROM` are set, otherwise log only. The request route always answers 202, never awaits delivery, and keeps at most three live links per account. Never log tokens or recipient addresses in production.

### Public website (design pass, December 2026)
- Homepage `pages/Landing.tsx` (two-column sections, only real API data, no invented figures); public styles in `styles/site.css`; footer `components/layout/Footer.tsx` (public layouts only, never the dashboard).
- Header groups: Trading, 4HUB AI, Learn, Community, Pricing. Legal and contact pages: `pages/Info.tsx`. **All legal text is a draft awaiting the owner's legal review**; do not remove the notice or fill "Not yet decided" items without the owner.
- Contact and social links come only from `VITE_SUPPORT_EMAIL` / `VITE_SOCIAL_*` (build time). Never hardcode company details.
- `public/media/preview-*.webp` are real screenshots; retake them when those screens change. Motion is CSS only and respects reduced motion. Per-page SEO: `lib/useMeta.ts`.

### Owner changes (latest; replaces every earlier palette note)
- **Palette is the logo's:** navy, **orange** `#FF7A1C` (primary accent and buttons) and white, defined only in `tokens.css`. Sky blue, coral and periwinkle are retired. Gains stay green and losses red.
- **Migrations run at server start** (`apps/api/src/index.ts`), because the host may have no pre-deploy step. A failed migration stops the new process. `npm run migrate` still works.
- **Signal cards** show the uploaded screenshot whole, beside the levels (stacked on narrow cards), one signal per row. Premium screenshots are never sent to members without access.

### Themes, social accounts and landing backdrop (latest)
- **Dark and light:** tokens in `tokens.css` (`:root` dark, `:root[data-theme='light']`); never hardcode a surface or text colour. `public/theme.js` applies the saved choice before paint; `lib/theme.ts` changes it. Light mode uses a deeper orange (`#B34F00`) for contrast.
- **Social accounts:** `social_links` (migration 021), edited at **Admin → Social accounts**, shown on the homepage and footer. Addresses must be https on the platform's own domain. Icons come from the pinned `simple-icons` package; do not redraw brand marks. `VITE_SOCIAL_*` no longer exists.
- **Landing page:** the owner's video is one fixed backdrop behind every section (`.page-backdrop`); sections and cards are translucent.

## Trading Academy (details: `docs/trading-academy.md`)
- Code: `apps/api/src/academy/`, routes `academy.ts` / `adminAcademy.ts`, web `pages/academy/`, migration `022`.
- Academy courses are `courses` rows with `structured = true`; resource-video course queries exclude them.
- Unlock rules live in `gates()`; never add a second copy. Answer keys and pass/fail are server only.
- Demo Challenge grading is the pure `challengeRules.ts`; change `methodology()` with it. Never fail a student for missing data.
- MT5 is a read-only HTTP bridge boundary (`mt5.ts`). Investor passwords only, AES-256-GCM at rest, never logged or returned.
  This supersedes the earlier "no investor password" journal rule for the Demo Challenge only. The fake gateway is for tests only.

