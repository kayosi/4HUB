/**
 * The seam for a future MT5 integration. NOTHING implements it yet: 4HUB has no MT5 connector, no provider account and no configuration for one.
 * This file defines what a provider must offer, and `providerStatus()` is how the app says (honestly) that none is configured.
 *
 * Read-only by construction: the interface has no method that places, changes or closes an order, moves money or changes a stop loss or take profit,
 * and a provider must never be given a member's broker password, a one-time code or a private key.
 */
export interface ProviderAccount {
  externalAccountId: string;
  label: string;
  currency: string | null;
  timezone: string | null;
}
export interface ProviderTrade {
  providerTradeId: string;
  symbol: string;
  direction: 'buy' | 'sell';
  volume: number;
  openedAt: Date;
  closedAt: Date | null;
  entryPrice: number;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  /** Realized profit and the costs, in minor units of the account currency (costs negative). Null profit = still open. */
  profitMinor: number | null;
  commissionMinor: number;
  swapMinor: number;
  feeMinor: number;
  currency: string;
}
export interface TradeProvider {
  readonly id: string;
  /** Closed-trade history for an account the member has consented to link, since `since` (all history when omitted). */
  fetchTrades(account: ProviderAccount, since?: Date): Promise<ProviderTrade[]>;
}

/** What is needed before a real provider can be connected. Shown to the member and in the documentation. */
export const PROVIDER_REQUIREMENTS = [
  'An approved MT5 data provider (or an authorised read-only connection method) with a contract and API access for 4Hub Trading Lab.',
  'Provider credentials held only in the server\'s configuration or encrypted storage, never in the browser or the database table of accounts.',
  'A consent step in which the member authorises read-only access, and a way for them to disconnect.',
  'A scheduled sync job that calls TradeProvider.fetchTrades and writes the result with ingestTrades (idempotent by provider trade id).',
] as const;

export interface ProviderStatus {
  available: boolean;
  provider: string | null;
  reason: string;
  requirements: readonly string[];
}

/** Today: no provider is implemented, so none can be available, whatever the configuration says. */
export function providerStatus(): ProviderStatus {
  return {
    available: false,
    provider: null,
    reason: 'MT5 account connection is not available yet. Nothing is imported automatically.',
    requirements: PROVIDER_REQUIREMENTS,
  };
}
