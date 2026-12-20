import type { SignalRow, UpdateRow } from './model.js';

/**
 * TRACK-RECORD METHODOLOGY (version 1.0). This file is the single definition: the API serves `METHODOLOGY` to the interface, and every
 * number on the track-record page comes from the functions below. If a rule changes here, bump `version` and update the documentation.
 *
 * What is measured: the signals 4HUB published, and the outcomes 4HUB staff recorded for them. Nothing is inferred from market data,
 * nothing is estimated, and a signal with no recorded outcome is never counted as a win or a loss.
 */

/** Fewer scored signals than this and the interface shows counts but no win rate: a handful of trades says nothing. */
export const MIN_SCORED = 10;

export const OUTCOMES = ['win', 'loss', 'breakeven', 'unscored', 'open', 'cancelled', 'expired'] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const METHODOLOGY = {
  version: '1.0',
  minScored: MIN_SCORED,
  summary:
    'These figures come from the signals 4Hub Trading Lab published and the outcomes 4Hub Trading Lab staff recorded for them. They are not based on a broker account, ' +
    'are not independently audited, and say nothing about what will happen to future signals.',
  period:
    'A date range selects signals by the day they were published (UTC), and includes both the first and the last day. A signal is counted in the period it was published, ' +
    'whenever it was closed, so signals that are still open or that closed later are never left out.',
  eligible: 'Every signal published in the period, whether free or premium, and whatever happened to it. Nothing is excluded or hidden.',
  outcomes: [
    { key: 'win', label: 'Win', definition: 'Closed with a take profit hit, or closed manually with positive recorded pips.' },
    { key: 'loss', label: 'Loss', definition: 'Closed with the stop loss hit, or closed manually with negative recorded pips.' },
    { key: 'breakeven', label: 'Breakeven', definition: 'Closed at breakeven, or closed manually with zero recorded pips. Counted as a result that was not a win.' },
    { key: 'unscored', label: 'Closed, no outcome recorded', definition: 'Closed manually without recorded pips, so whether it made or lost money is not known. Shown separately and never counted as a win or a loss.' },
    { key: 'open', label: 'Open', definition: 'Still active: no outcome has been recorded yet. Excluded from every win rate and average until it closes.' },
    { key: 'cancelled', label: 'Cancelled', definition: 'Withdrawn before the entry was reached. Never a trade, so not part of any win rate.' },
    { key: 'expired', label: 'Expired', definition: 'Not entered before it expired. Never a trade, so not part of any win rate.' },
  ],
  winRate: {
    formula: 'wins ÷ (wins + losses + breakevens), shown as a percentage',
    definition:
      'The denominator is every signal that closed with a known result ("scored" signals). Breakevens stay in the denominator, so they lower the win rate rather than being ignored. ' +
      'Open, cancelled, expired and no-outcome signals are not in it.',
  },
  plannedRiskReward: {
    definition:
      'For each signal, the distance from the published entry to take profit 1, divided by the distance from the published entry to the published stop loss, using the levels as first published. ' +
      'The average is over all eligible signals, including open ones, so it does not depend on how any of them turned out. It describes what was planned, not what was achieved.',
  },
  realizedR: {
    definition:
      'The result of a closed signal in units of its original risk (R). A take profit hit is the distance to the take profit that was hit divided by the original risk; ' +
      'a stop loss hit is the distance to the final stop divided by the original risk (so −1R if the stop never moved); breakeven is 0R.',
    assumptions: [
      'It assumes the trade was exited exactly at the recorded take profit or stop loss price. Real fills include spread and slippage, so actual results would differ.',
      'It is calculated only for signals whose entry price was not changed after publishing.',
      'Manually closed signals are not included, because only pips (not an exit price) are recorded for them.',
    ],
  },
  notCalculated: [
    'Profit, return or account growth: no position sizes or broker data are recorded.',
    'Total or average pips: pips are entered by staff, differ in meaning between instruments, and cannot be added up across them honestly. Recorded pips are shown per signal only.',
    'Strategy-level results: signals are not tagged with a strategy.',
  ],
  limitations: [
    'Outcomes are recorded by 4Hub Trading Lab staff. Corrections are possible, are always recorded with a reason, and are marked on the signal.',
    'Entry, take profit and stop loss events are recorded by staff, not detected from a price feed, so times can lag the market.',
    'A small number of signals can produce any win rate by chance. Below the minimum sample the win rate is not shown.',
  ],
  disclaimer:
    'Past performance does not guarantee future results. Trading leveraged products involves a substantial risk of loss and is not suitable for everyone. ' +
    'Signals are general information, not personal financial advice. Never risk money you cannot afford to lose.',
} as const;

// ---------------------------------------------------------------------------------------------------- classification
/** Which outcome bucket a signal belongs to. Pure: depends only on what was recorded. */
export function classify(s: Pick<SignalRow, 'status' | 'result' | 'pips'>): Outcome {
  if (s.status === 'active') return 'open';
  switch (s.result) {
    case 'tp_hit': return 'win';
    case 'sl_hit': return 'loss';
    case 'breakeven': return 'breakeven';
    case 'cancelled': return 'cancelled';
    case 'expired': return 'expired';
    case 'closed_manual':
      if (s.pips === null || s.pips === undefined) return 'unscored';
      return s.pips > 0 ? 'win' : s.pips < 0 ? 'loss' : 'breakeven';
    default:
      return 'unscored'; // closed with no result at all: unknown, never assumed
  }
}

// ---------------------------------------------------------------------------------------------------- original levels
export interface Levels { entry: number; stopLoss: number; takeProfit1: number | null; entryChanged: boolean }

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * The entry, stop loss and first take profit AS FIRST PUBLISHED. Edits overwrite the live columns, but every change is in the audit history
 * with its before/after, so the originals are recovered by undoing the changes from newest to oldest.
 */
export function originalLevels(s: SignalRow, changes: Pick<UpdateRow, 'changes' | 'created_at'>[]): Levels {
  const out: Levels = { entry: s.entry, stopLoss: s.stop_loss, takeProfit1: s.take_profit_1, entryChanged: false };
  const newestFirst = [...changes].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  for (const u of newestFirst) {
    const c = u.changes ?? {};
    if (c.entry) { out.entry = num(c.entry.from) ?? out.entry; out.entryChanged = true; }
    if (c.stopLoss) out.stopLoss = num(c.stopLoss.from) ?? out.stopLoss;
    if (c.takeProfit1) out.takeProfit1 = num(c.takeProfit1.from);
  }
  return out;
}

const sign = (s: Pick<SignalRow, 'direction'>) => (s.direction === 'buy' ? 1 : -1);
const risk = (s: SignalRow, o: Levels) => sign(s) * (o.entry - o.stopLoss);

/** Planned reward-to-risk to take profit 1 at publication, or null if it cannot be stated. */
export function plannedRiskReward(s: SignalRow, o: Levels): number | null {
  const r = risk(s, o);
  if (!(r > 0) || o.takeProfit1 === null) return null;
  const reward = sign(s) * (o.takeProfit1 - o.entry);
  return reward > 0 ? reward / r : null;
}

/** Result in R for a closed signal, or null when it cannot be stated reliably (see METHODOLOGY.realizedR). */
export function realizedR(s: SignalRow, outcome: Outcome, o: Levels): number | null {
  if (o.entryChanged) return null;
  const r = risk(s, o);
  if (!(r > 0)) return null;
  if (s.result === 'tp_hit') {
    const tp = [s.take_profit_1, s.take_profit_2, s.take_profit_3][(s.tp_level ?? 1) - 1];
    return tp === null || tp === undefined ? null : (sign(s) * (tp - o.entry)) / r;
  }
  if (s.result === 'sl_hit') return (sign(s) * (s.stop_loss - o.entry)) / r;
  if (s.result === 'breakeven') return 0;
  return null; // manual closes, unscored, open, cancelled, expired: no exit price recorded
}

// ---------------------------------------------------------------------------------------------------- aggregation
export interface Evaluated {
  signal: SignalRow;
  outcome: Outcome;
  plannedRR: number | null;
  realizedR: number | null;
  corrected: boolean;
}

export function evaluate(s: SignalRow, changes: Pick<UpdateRow, 'changes' | 'created_at'>[], corrected: boolean): Evaluated {
  const outcome = classify(s);
  const levels = originalLevels(s, changes);
  return { signal: s, outcome, plannedRR: plannedRiskReward(s, levels), realizedR: realizedR(s, outcome, levels), corrected };
}

export interface Counts {
  /** Everything published in the selection. Always equals completed + open + cancelled + expired. */
  eligible: number;
  win: number; loss: number; breakeven: number; unscored: number; open: number; cancelled: number; expired: number;
  /** Closed with a trading outcome of any kind (win + loss + breakeven + unscored). */
  completed: number;
  /** The win-rate denominator: win + loss + breakeven. */
  scored: number;
  /** wins ÷ scored as a percentage with one decimal, or null when nothing is scored. */
  winRate: number | null;
  /** Whether `scored` reaches the minimum sample; the interface shows no win rate below it. */
  sufficient: boolean;
}

export function count(items: Evaluated[]): Counts {
  const c = { win: 0, loss: 0, breakeven: 0, unscored: 0, open: 0, cancelled: 0, expired: 0 };
  for (const e of items) c[e.outcome]++;
  const scored = c.win + c.loss + c.breakeven;
  const completed = scored + c.unscored;
  return {
    eligible: items.length, ...c, completed, scored,
    winRate: scored === 0 ? null : Math.round((c.win / scored) * 1000) / 10,
    sufficient: scored >= MIN_SCORED,
  };
}

export interface Average { value: number | null; /** signals the average is based on */ n: number }
const avg = (xs: number[]): Average => ({ value: xs.length === 0 ? null : Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100, n: xs.length });

export interface Summary extends Counts {
  /** Average planned reward-to-risk of all eligible signals at publication. */
  plannedRR: Average;
  /** Average realized R over scored signals whose result in R can be stated; `unavailable` scored signals are left out. */
  realizedR: Average & { unavailable: number };
  /** Closed signals whose recorded pips contradict their result (older records), reported rather than hidden. */
  inconsistent: number;
  /** Signals whose recorded outcome was corrected after the fact. */
  corrected: number;
}

export function summarize(items: Evaluated[]): Summary {
  const c = count(items);
  const planned = items.map((e) => e.plannedRR).filter((v): v is number => v !== null);
  const scoredItems = items.filter((e) => e.outcome === 'win' || e.outcome === 'loss' || e.outcome === 'breakeven');
  const rs = scoredItems.map((e) => e.realizedR).filter((v): v is number => v !== null);
  const inconsistent = items.filter((e) => {
    const { result, pips } = e.signal;
    return pips !== null && ((result === 'tp_hit' && pips < 0) || (result === 'sl_hit' && pips > 0));
  }).length;
  return { ...c, plannedRR: avg(planned), realizedR: { ...avg(rs), unavailable: scoredItems.length - rs.length }, inconsistent, corrected: items.filter((e) => e.corrected).length };
}

export interface Group extends Counts { key: string }
export function groupBy(items: Evaluated[], keyOf: (e: Evaluated) => string, order: (a: Group, b: Group) => number): Group[] {
  const buckets = new Map<string, Evaluated[]>();
  for (const e of items) { const k = keyOf(e); (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(e); }
  return [...buckets].map(([key, list]) => ({ key, ...count(list) })).sort(order);
}
export const monthOf = (d: Date) => d.toISOString().slice(0, 7);
