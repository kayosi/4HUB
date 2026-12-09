export type Outcome = 'win' | 'loss' | 'breakeven' | 'unscored' | 'open' | 'cancelled' | 'expired';

export interface Counts {
  eligible: number; win: number; loss: number; breakeven: number; unscored: number; open: number; cancelled: number; expired: number;
  completed: number; scored: number; winRate: number | null; sufficient: boolean;
}
export interface Average { value: number | null; n: number }
export interface Summary extends Counts { plannedRR: Average; realizedR: Average & { unavailable: number }; inconsistent: number; corrected: number }
export interface Group extends Counts { key: string }
export interface Methodology {
  version: string; minScored: number; summary: string; period: string; eligible: string; disclaimer: string;
  outcomes: { key: Outcome; label: string; definition: string }[];
  winRate: { formula: string; definition: string };
  plannedRiskReward: { definition: string };
  realizedR: { definition: string; assumptions: string[] };
  notCalculated: string[]; limitations: string[];
}
export interface Report {
  methodology: Methodology;
  filters: { asset: string | null; direction: string | null; timeframe: string | null; visibility: string | null; from: string | null; to: string | null };
  generatedAt: string; assets: string[]; summary: Summary;
  byAsset: Group[]; byDirection: Group[]; byVisibility: Group[]; byMonth: Group[];
}
export interface LedgerRow {
  id: string; asset: string; direction: 'buy' | 'sell'; timeframe: string; visibility: 'free' | 'premium'; outcome: Outcome; result: string | null; lifecycle: string;
  createdAt: string; entryReachedAt: string | null; resultAt: string | null; closedAt: string | null; corrected: boolean; locked: boolean;
  tpLevel?: number | null; pips?: number | null; plannedRR?: number | null; realizedR?: number | null;
}
export interface LedgerPage { signals: LedgerRow[]; total: number; limit: number; offset: number; hasMore: boolean }

export const OUTCOME_LABEL: Record<Outcome, string> = {
  win: 'Win', loss: 'Loss', breakeven: 'Breakeven', unscored: 'Closed, no outcome recorded', open: 'Open', cancelled: 'Cancelled', expired: 'Expired',
};
/** Every outcome is listed with the same weight: a loss is never smaller, lighter or further down than a win. */
export const OUTCOME_ORDER: Outcome[] = ['win', 'loss', 'breakeven', 'unscored', 'open', 'cancelled', 'expired'];
export const outcomeTone = (o: Outcome) => (o === 'win' ? 'result-positive' : o === 'loss' ? 'result-negative' : '');

export const fmtPercent = (n: number) => `${n.toFixed(1)}%`;
export const fmtR = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}R`;
export const fmtMonth = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

export type Period = 'all' | '30d' | '90d' | '12m' | 'custom';
/** The calendar day (UTC) `days` ago, as YYYY-MM-DD. */
export const daysAgo = (days: number, now = new Date()) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
export function periodRange(p: Period, custom: { from: string; to: string }, now = new Date()): { from?: string; to?: string } {
  if (p === '30d') return { from: daysAgo(30, now) };
  if (p === '90d') return { from: daysAgo(90, now) };
  if (p === '12m') return { from: daysAgo(365, now) };
  if (p === 'custom') return { ...(custom.from ? { from: custom.from } : {}), ...(custom.to ? { to: custom.to } : {}) };
  return {};
}
