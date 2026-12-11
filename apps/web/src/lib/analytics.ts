/** Types and date helpers for the administrator analytics reports. All figures come from the API; nothing is computed or invented here. */
export interface Definition { key: string; label: string; definition: string }
export interface RangeInfo { from: string; to: string; days: number; interval: 'day' | 'month'; timezone: 'UTC' }
export interface Bucketed { bucket: string; start: string; end: string }
interface Base { range: RangeInfo; generatedAt: string; note: string; definitions: Definition[] }

export interface UsersReport extends Base {
  total: number; newUsers: number;
  registrations: (Bucketed & { newUsers: number })[];
  roles: { role: string; users: number }[];
  membership: { withAccess: number; withoutAccess: number };
  active: { asOf: string; windows: { windowDays: number; users: number; shareOfRegistered: number | null }[]; sources: string[] };
}
export interface MoneyLine { currency: string; grossMinor: number; refundedMinor: number; netMinor: number; payments: number }
export interface RevenueReport extends Base {
  totals: (MoneyLine & { refundedPayments: number })[];
  byProvider: (MoneyLine & { provider: string })[];
  bySource: (MoneyLine & { kind: 'plan' | 'product' })[];
  series: { currency: string; points: (Bucketed & { grossMinor: number; refundedMinor: number; netMinor: number; payments: number })[] }[];
  attempts: { succeeded: number; failed: number; cancelled: number; pending: number; started: number };
  subscriptions: {
    new: number; series: (Bucketed & { paid: number; granted: number })[];
    states: { active: number; grace: number; expired: number; cancelled: number; withAccess: number };
    plans: { planCode: string; planName: string; subscribers: number }[];
  };
}
export interface Counts { eligible: number; win: number; loss: number; breakeven: number; unscored: number; open: number; cancelled: number; expired: number; completed: number; scored: number; winRate: number | null; sufficient: boolean }
export interface SignalsReport extends Base {
  filters: Record<string, string | null>;
  methodology: { minScored?: number; [k: string]: unknown };
  summary: Counts & { plannedRR: { value: number | null; n: number }; realizedR: { value: number | null; n: number; unavailable: number }; inconsistent: number; corrected: number };
  series: (Bucketed & { published: number; wins: number; losses: number; breakeven: number; unscored: number; open: number; cancelled: number; expired: number })[];
  byAsset: (Counts & { key: string })[]; byDirection: (Counts & { key: string })[]; byVisibility: (Counts & { key: string })[];
  unavailable: { metric: string; reason: string }[];
}
export interface MarketplaceReport extends Base {
  products: { byStatus: Record<string, number>; publishedInRange: number };
  acquisitions: { paid: number; free: number; refunded: number; series: (Bucketed & { paid: number; free: number; refunded: number })[] };
  downloads: { total: number; uniqueDownloaders: number; series: (Bucketed & { downloads: number })[] };
  popularity: { productId: string; name: string; paid: number; free: number; acquisitions: number; downloads: number; rating: { avg: number | null; n: number } }[];
  reviews: { counted: number; average: number | null; newInRange: number; distribution: { rating: number; reviews: number }[] };
}
export interface CommunityReport extends Base {
  rooms: { active: number; archived: number; busiest: { roomId: string; name: string; messages: number; posters: number }[] };
  messages: { total: number; removedOrHidden: number; participants: number; series: (Bucketed & { messages: number; participants: number })[] };
  moderation: {
    reportsFiled: number; filedByStatus: Record<string, number>; byReason: Record<string, number>; openNow: number; closedInRange: Record<string, number>;
    restrictionsIssued: Record<string, number>; messagesHidden: number; series: (Bucketed & { reports: number })[];
  };
}

export const MAX_DAYS = 366;
const DAY = 86_400_000;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const utcToday = (now = new Date()) => isoDay(now);
export const daysAgo = (days: number, now = new Date()) => isoDay(new Date(new Date(utcToday(now) + 'T00:00:00Z').getTime() - days * DAY));
export const PRESETS = [{ label: 'Last 7 days', days: 7 }, { label: 'Last 30 days', days: 30 }, { label: 'Last 90 days', days: 90 }, { label: 'Last 12 months', days: 365 }] as const;
export const presetRange = (days: number, now = new Date()) => ({ from: daysAgo(days - 1, now), to: utcToday(now) });

/** The same checks the server makes, so the person sees the problem before a request is sent. Returns a message or null. */
export function checkRange(from: string, to: string, now = new Date()): string | null {
  const ok = /^\d{4}-\d{2}-\d{2}$/;
  if (!ok.test(from) || !ok.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return 'Choose a start and an end date.';
  if (from > to) return 'The start date must not be after the end date.';
  if (to > utcToday(now)) return 'The end date cannot be in the future.';
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  if (days > MAX_DAYS) return `Choose a range of at most ${MAX_DAYS} days.`;
  return null;
}
export const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
export const bucketLabel = (b: string) => (b.length === 7 ? new Date(`${b}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }) : new Date(`${b}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }));
