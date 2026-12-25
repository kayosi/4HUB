import { formatMoney } from './billing';

export type Emotion = 'calm' | 'confident' | 'neutral' | 'excited' | 'anxious' | 'frustrated' | 'fearful';
export const EMOTIONS: { id: Emotion; label: string }[] = [
  { id: 'calm', label: 'Calm' }, { id: 'confident', label: 'Confident' }, { id: 'neutral', label: 'Neutral' }, { id: 'excited', label: 'Excited' },
  { id: 'anxious', label: 'Anxious' }, { id: 'frustrated', label: 'Frustrated' }, { id: 'fearful', label: 'Fearful' },
];
export type EntryKind = 'general' | 'day' | 'week' | 'trade';
export const KIND_LABEL: Record<EntryKind, string> = { general: 'General reflection', day: 'Trading day', week: 'Week or period', trade: 'Single trade' };

export interface Trade {
  id: string; accountId: string; symbol: string; direction: 'buy' | 'sell'; volume: number; openedAt: string; closedAt: string | null;
  entryPrice: number; exitPrice: number | null; stopLoss: number | null; takeProfit: number | null;
  profitMinor: number | null; commissionMinor: number; swapMinor: number; feeMinor: number; netMinor: number | null; currency: string; durationSeconds: number | null;
}
export interface Entry {
  id: string; kind: EntryKind; tradeId: string | null; periodStart: string | null; periodEnd: string | null; title: string; strategy: string; reason: string;
  emotionBefore: Emotion | null; emotionAfter: Emotion | null; wentWell: string; wentWrong: string; lessons: string; improve: string; notes: string; createdAt: string; updatedAt: string;
}
export type GoalStatus = 'active' | 'achieved' | 'missed' | 'paused';
export interface Goal {
  id: string; title: string; description: string; unit: string; targetValue: number | null; currentValue: number; progress: number | null;
  startDate: string; endDate: string | null; status: GoalStatus; reflection: string;
}
export interface GoalUpdate { id: string; value: number; note: string; createdAt: string }
export interface ActivityBucket { period: string; trades: number; wins: number; losses: number; netMinor: number }
export interface Calendar { month: string; currencies: { currency: string; totalMinor: number; trades: number; days: ActivityBucket[] }[]; journaled: string[] }
export interface CurrencyMetrics {
  currency: string; trades: number; wins: number; losses: number; breakeven: number; winRate: number | null; grossProfitMinor: number; costsMinor: number;
  realizedMinor: number; averageWinMinor: number | null; averageLossMinor: number | null; profitFactor: number | null; bestMinor: number; worstMinor: number;
  averageDurationSeconds: number | null; activity: ActivityBucket[];
}
export interface Account {
  id: string; provider: string; label: string; currency: string | null; timezone: string | null; status: 'connected' | 'error' | 'disconnected';
  consentedAt: string; lastSyncedAt: string | null; lastSyncStatus: 'ok' | 'error' | null; lastSyncError: string | null;
}
export interface Mt5Status { available: boolean; provider: string | null; reason: string; requirements: string[] }
export interface Overview {
  range: { from: string | null; to: string | null; accountId: string | null; by: 'day' | 'week' | 'month' };
  metrics: CurrencyMetrics[]; openTrades: number; recentTrades: Trade[]; goals: Goal[]; recentEntries: Entry[];
  status: { mt5: Mt5Status; accounts: Account[] }; methodology: Record<string, string | number>;
}

/** Signed money for results: "+$12.50" / "-$3". Zero has no sign. */
export function signedMoney(minor: number, currency: string): string {
  const abs = formatMoney(Math.abs(minor), currency);
  return minor > 0 ? `+${abs}` : minor < 0 ? `-${abs}` : abs;
}
export const tone = (minor: number | null) => (minor === null || minor === 0 ? '' : minor > 0 ? 'pos' : 'neg');
export const percent = (r: number | null) => (r === null ? '—' : `${Math.round(r * 1000) / 10}%`);
export function duration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const shortDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const today = () => new Date().toISOString().slice(0, 10);
