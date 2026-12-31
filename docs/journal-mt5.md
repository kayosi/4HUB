# Trading journal and MT5: what exists and what is still needed

## Status: **MT5 import is NOT implemented**

4Hub Trading Lab has **no connection to any member's MT5 (or other broker) account**. A search of the repository found no connector, adapter, provider
configuration, secret, account-connection model or sync code: every "MT5" reference is the *platform label of a marketplace product* (Expert Advisors and bots
that members download). Nothing is imported automatically, and the app never shows a "connected" status that is not real.

## What the journal does today (all real, all private to the member)

- Journal entries (trade / day / week / general), with strategy, reasons, emotions before and after, what went well or wrong, lessons and improvements.
- Personal goals with a target, unit, dates, status, reflection and a history of progress updates. No profit targets are offered or suggested.
- Server-side performance maths (`apps/api/src/journal/metrics.ts`) over stored trade rows, with the rules written out in `METHODOLOGY` and shown on the page.
- A clearly marked disconnected state (`GET /api/journal/status`, the "MT5 accounts" tab).

Until a provider is connected there are no trade rows, so the performance cards, trade history and trade-linked notes are empty. That is intentional: nothing is estimated or typed in by hand.

## What is prepared for a future connection (not active)

- Tables `trading_accounts` (consent, status, last sync) and `journal_trades` (unique per `account_id` + `provider_trade_id`), migration `017_trading_journal.sql`.
- `apps/api/src/journal/provider.ts`: the `TradeProvider` interface. It is **read-only by design**: there is no method to place, change or close orders, move money, or edit stop-loss or take-profit.
- `apps/api/src/journal/ingest.ts`: `ingestTrades()` writes provider trades idempotently (a retry, a later sync or a corrected closed trade updates the same row), checks the account belongs to the user, and records sync status. It has no caller in production yet; tests drive it with clearly labelled synthetic fixtures.
- Ownership: every journal query is scoped to the signed-in user, and someone else's id is answered with 404.

## What is required to finish the integration

1. **A provider.** An approved MT5 data provider, or an authorised read-only connection method, with a commercial agreement and API access for 4Hub Trading Lab. The choice and its API terms decide the rest; this has not been chosen and no API has been assumed.
2. **Secrets.** Provider credentials in server configuration (add to `config.ts` and `.env.example`) or encrypted storage. Never in the browser, never in `trading_accounts`.
3. **A consent and connect flow** that authorises *read-only* access at the provider (not by collecting the member's broker password, investor password, one-time codes or private keys, none of which 4Hub Trading Lab may ask for), stores a `trading_accounts` row with `consented_at`, and a disconnect action (already present: `DELETE /api/journal/accounts/:id`).
4. **A sync job** (scheduler or provider webhooks) that calls `TradeProvider.fetchTrades(account, since)` and `ingestTrades()`, with retries and `recordSyncFailure()`.
5. **Account metadata**: currency and timezone from the provider. Today the journal uses UTC days and never adds amounts across currencies.
6. **Balance, equity, deposits and withdrawals** need their own provider data and tables; they are deliberately absent, so deposits cannot be mistaken for trading profit.
7. Replace `providerStatus()` so that `available` is true only when a real provider is configured and healthy.

## Exception: Demo Challenge
The Trading Academy's Demo Challenge (docs/trading-academy.md) does ask for an MT5 investor (read-only) password, and only when a
bridge is configured. General journal account linking is unchanged. The main trading password is never requested.
