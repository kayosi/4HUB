/**
 * Journal performance, computed on the server from stored trade rows only (never from anything the browser sends).
 * One place for the rules: the API, the page and the docs all use METHODOLOGY.
 */
export const METHODOLOGY = {
  version: 1,
  period: 'Trades are counted in the period in which they were CLOSED (UTC dates).',
  result: 'A trade\'s result is its profit plus commission, swap and fees (costs are stored as negative amounts).',
  win: 'A win has a result above zero; a loss, below zero; a trade at exactly zero is break-even.',
  winRate: 'Win rate = wins / (wins + losses). Break-even trades are not counted in it. Not shown when there are no wins or losses.',
  profitFactor: 'Profit factor = total of winning results / total of losing results (as a positive number). Not shown without at least one winning and one losing trade.',
  currency: 'Amounts are never added across currencies: each account currency is summarised separately.',
  excluded: 'Open trades, deposits, withdrawals, balance and equity are not part of these figures.',
} as const;

export interface MetricTrade {
  opened_at: Date | string;
  closed_at: Date | string;
  profit_minor: number;
  commission_minor: number;
  swap_minor: number;
  fee_minor: number;
  currency: string;
}
export type Granularity = 'day' | 'week' | 'month';
export interface ActivityBucket { period: string; trades: number; wins: number; losses: number; netMinor: number }
export interface CurrencyMetrics {
  currency: string;
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number | null;
  grossProfitMinor: number;
  costsMinor: number;
  realizedMinor: number;
  averageWinMinor: number | null;
  averageLossMinor: number | null;
  profitFactor: number | null;
  bestMinor: number;
  worstMinor: number;
  averageDurationSeconds: number | null;
  activity: ActivityBucket[];
}

const time = (d: Date | string) => new Date(d).getTime();
export const netOf = (t: Pick<MetricTrade, 'profit_minor' | 'commission_minor' | 'swap_minor' | 'fee_minor'>) =>
  t.profit_minor + t.commission_minor + t.swap_minor + t.fee_minor;

/** The label of the bucket a close time falls in: the day, the Monday of its week, or the month (all UTC). */
export function bucketOf(d: Date | string, by: Granularity): string {
  const x = new Date(time(d));
  if (by === 'month') return x.toISOString().slice(0, 7);
  if (by === 'week') {
    const day = (x.getUTCDay() + 6) % 7; // Monday = 0
    return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate() - day)).toISOString().slice(0, 10);
  }
  return x.toISOString().slice(0, 10);
}

const round = (n: number) => Math.round(n);

export function summarize(trades: MetricTrade[], by: Granularity = 'day'): CurrencyMetrics[] {
  const groups = new Map<string, MetricTrade[]>();
  for (const t of trades) groups.set(t.currency, [...(groups.get(t.currency) ?? []), t]);
  const out: CurrencyMetrics[] = [];
  for (const [currency, list] of groups) {
    const nets = list.map(netOf);
    const wins = nets.filter((n) => n > 0);
    const losses = nets.filter((n) => n < 0);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const buckets = new Map<string, ActivityBucket>();
    list.forEach((t, i) => {
      const key = bucketOf(t.closed_at, by);
      const b = buckets.get(key) ?? { period: key, trades: 0, wins: 0, losses: 0, netMinor: 0 };
      b.trades += 1;
      if (nets[i]! > 0) b.wins += 1;
      if (nets[i]! < 0) b.losses += 1;
      b.netMinor += nets[i]!;
      buckets.set(key, b);
    });
    out.push({
      currency,
      trades: list.length,
      wins: wins.length,
      losses: losses.length,
      breakeven: nets.length - wins.length - losses.length,
      winRate: wins.length + losses.length > 0 ? wins.length / (wins.length + losses.length) : null,
      grossProfitMinor: sum(list.map((t) => t.profit_minor)),
      costsMinor: sum(list.map((t) => t.commission_minor + t.swap_minor + t.fee_minor)),
      realizedMinor: sum(nets),
      averageWinMinor: wins.length ? round(sum(wins) / wins.length) : null,
      averageLossMinor: losses.length ? round(sum(losses) / losses.length) : null,
      profitFactor: wins.length && losses.length ? Math.round((sum(wins) / Math.abs(sum(losses))) * 100) / 100 : null,
      bestMinor: Math.max(...nets),
      worstMinor: Math.min(...nets),
      averageDurationSeconds: list.length ? round(sum(list.map((t) => Math.max(0, time(t.closed_at) - time(t.opened_at)) / 1000)) / list.length) : null,
      activity: [...buckets.values()].sort((a, b) => a.period.localeCompare(b.period)),
    });
  }
  return out.sort((a, b) => b.trades - a.trades || a.currency.localeCompare(b.currency));
}
