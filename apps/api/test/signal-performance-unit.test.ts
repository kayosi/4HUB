import { describe, expect, it } from 'vitest';
import type { SignalRow } from '../src/signals/model.js';
import { classify, count, evaluate, groupBy, METHODOLOGY, MIN_SCORED, monthOf, originalLevels, plannedRiskReward, summarize, type Evaluated, type Outcome } from '../src/signals/performance.js';

const T = (iso: string) => new Date(iso);
const base: SignalRow = {
  id: 's', asset: 'XAUUSD', direction: 'buy', timeframe: 'H1', entry: 100, stop_loss: 90, take_profit_1: 120, take_profit_2: 130, take_profit_3: 150, risk_level: 'low',
  analysis: '', teaser: '', visibility: 'free', status: 'closed', result: null, tp_level: null, pips: null, created_by: 'u', created_at: T('2026-02-10T12:00:00Z'),
  updated_at: T('2026-02-10T12:00:00Z'), closed_at: T('2026-02-11T12:00:00Z'), entry_reached_at: null, result_at: null,
};
const sig = (o: Partial<SignalRow> = {}): SignalRow => ({ ...base, ...o });
const ev = (o: Partial<SignalRow> = {}, changes: Parameters<typeof evaluate>[1] = [], corrected = false) => evaluate(sig(o), changes, corrected);
const of = (n: number, o: Partial<SignalRow>): Evaluated[] => Array.from({ length: n }, () => ev(o));

describe('classify', () => {
  it.each([
    [{ status: 'active', result: null, pips: null }, 'open'],
    [{ status: 'active', result: 'tp_hit', pips: 5 }, 'open'], // an active signal is open, whatever stray result it carries
    [{ status: 'closed', result: 'tp_hit', pips: null }, 'win'], [{ status: 'closed', result: 'sl_hit', pips: null }, 'loss'],
    [{ status: 'closed', result: 'breakeven', pips: null }, 'breakeven'], [{ status: 'closed', result: 'cancelled', pips: null }, 'cancelled'], [{ status: 'closed', result: 'expired', pips: null }, 'expired'],
    [{ status: 'closed', result: 'closed_manual', pips: 0.1 }, 'win'], [{ status: 'closed', result: 'closed_manual', pips: -0.1 }, 'loss'], [{ status: 'closed', result: 'closed_manual', pips: 0 }, 'breakeven'],
    [{ status: 'closed', result: 'closed_manual', pips: null }, 'unscored'], [{ status: 'closed', result: null, pips: null }, 'unscored'],
  ] as [Pick<SignalRow, 'status' | 'result' | 'pips'>, Outcome][])('%j is %s', (s, want) => expect(classify(s)).toBe(want));
});

describe('counts and the win-rate denominator', () => {
  const mixed = [
    ...of(3, { result: 'tp_hit', tp_level: 1 }), ...of(2, { result: 'sl_hit' }), ...of(1, { result: 'breakeven' }), ...of(1, { result: 'closed_manual' }),
    ...of(2, { status: 'active' }), ...of(1, { result: 'cancelled' }), ...of(1, { result: 'expired' }),
  ];
  it('counts every bucket, and the buckets add up to everything published', () => {
    const c = count(mixed);
    expect(c).toMatchObject({ eligible: 11, win: 3, loss: 2, breakeven: 1, unscored: 1, open: 2, cancelled: 1, expired: 1, completed: 7, scored: 6 });
    expect(c.eligible).toBe(c.completed + c.open + c.cancelled + c.expired);
    expect(c.completed).toBe(c.win + c.loss + c.breakeven + c.unscored);
  });
  it('win rate = wins / (wins + losses + breakevens): breakevens count against it, everything else is outside it', () => {
    expect(count(mixed).winRate).toBe(50); // 3 / 6
    // open, cancelled, expired and no-outcome signals cannot move it
    expect(count([...mixed, ...of(50, { status: 'active' }), ...of(50, { result: 'cancelled' }), ...of(50, { result: 'expired' }), ...of(50, { result: 'closed_manual' })]).winRate).toBe(50);
    // missing outcomes are not silently losses or wins
    expect(count(of(4, { result: 'closed_manual' })).winRate).toBeNull();
    expect(count(of(4, { result: 'closed_manual' }))).toMatchObject({ win: 0, loss: 0, unscored: 4, scored: 0 });
  });
  it('rounds to one decimal and is null when nothing is scored', () => {
    expect(count([...of(1, { result: 'tp_hit', tp_level: 1 }), ...of(2, { result: 'sl_hit' })]).winRate).toBe(33.3);
    expect(count([...of(2, { result: 'tp_hit', tp_level: 1 }), ...of(1, { result: 'sl_hit' })]).winRate).toBe(66.7);
    expect(count([]).winRate).toBeNull();
    expect(count([])).toMatchObject({ eligible: 0, scored: 0, sufficient: false });
  });
  it(`a win rate is "sufficient" from ${MIN_SCORED} scored signals`, () => {
    expect(count(of(MIN_SCORED - 1, { result: 'tp_hit', tp_level: 1 })).sufficient).toBe(false);
    expect(count(of(MIN_SCORED, { result: 'tp_hit', tp_level: 1 })).sufficient).toBe(true);
    expect(count([...of(MIN_SCORED - 1, { result: 'tp_hit', tp_level: 1 }), ...of(20, { status: 'active' })]).sufficient).toBe(false); // open signals do not make a sample
  });
});

describe('original levels', () => {
  const t = (n: number) => T(`2026-02-10T12:0${n}:00Z`);
  it('recovers the levels as first published by undoing later edits, newest first, whatever order they arrive in', () => {
    const s = sig({ stop_loss: 95, take_profit_1: 125 });
    const changes: Parameters<typeof originalLevels>[1] = [
      { created_at: t(3), changes: { takeProfit1: { from: 120, to: 125 } } },
      { created_at: t(1), changes: { stopLoss: { from: 90, to: 92 } } },
      { created_at: t(2), changes: { stopLoss: { from: 92, to: 95 } } },
    ];
    expect(originalLevels(s, changes)).toEqual({ entry: 100, stopLoss: 90, takeProfit1: 120, entryChanged: false });
  });
  it('flags a changed entry and recovers the first one', () => {
    const o = originalLevels(sig({ entry: 101 }), [{ created_at: t(1), changes: { entry: { from: 99, to: 101 } } }]);
    expect(o).toMatchObject({ entry: 99, entryChanged: true });
  });
  it('ignores changes to anything else, and survives odd stored values', () => {
    expect(originalLevels(sig(), [{ created_at: t(1), changes: { analysis: { from: null, to: null }, riskLevel: { from: 'low', to: 'high' } } }])).toMatchObject({ entry: 100, stopLoss: 90, entryChanged: false });
    expect(originalLevels(sig(), [{ created_at: t(1), changes: { stopLoss: { from: 'garbage', to: 95 } } }]).stopLoss).toBe(90);
  });
});

describe('planned reward-to-risk', () => {
  it('is the distance to TP1 over the distance to the stop, from the levels as first published', () => {
    expect(plannedRiskReward(sig(), originalLevels(sig(), []))).toBe(2); // 20 / 10
    const sell = sig({ direction: 'sell', entry: 100, stop_loss: 110, take_profit_1: 80 });
    expect(plannedRiskReward(sell, originalLevels(sell, []))).toBe(2);
    const moved = sig({ take_profit_1: 150 }); // TP1 was later moved; the plan is what was first published
    expect(plannedRiskReward(moved, originalLevels(moved, [{ created_at: T('2026-02-10T12:01:00Z'), changes: { takeProfit1: { from: 120, to: 150 } } }]))).toBe(2);
  });
  it('is null when it cannot be stated', () => {
    expect(plannedRiskReward(sig({ take_profit_1: null }), originalLevels(sig({ take_profit_1: null }), []))).toBeNull();
    expect(plannedRiskReward(sig({ stop_loss: 100 }), originalLevels(sig({ stop_loss: 100 }), []))).toBeNull(); // no risk
    expect(plannedRiskReward(sig({ take_profit_1: 95 }), originalLevels(sig({ take_profit_1: 95 }), []))).toBeNull(); // target on the wrong side
  });
});

describe('realized result in R', () => {
  const R = (o: Partial<SignalRow>, changes: Parameters<typeof evaluate>[1] = []) => ev(o, changes).realizedR;
  it('take profit hits are the distance to the level that was hit over the original risk', () => {
    expect(R({ result: 'tp_hit', tp_level: 1 })).toBe(2);
    expect(R({ result: 'tp_hit', tp_level: 2 })).toBe(3);
    expect(R({ result: 'tp_hit', tp_level: 3 })).toBe(5);
    expect(R({ direction: 'sell', entry: 100, stop_loss: 110, take_profit_1: 80, take_profit_2: 70, take_profit_3: null, result: 'tp_hit', tp_level: 2 })).toBe(3);
  });
  it('stop loss hits are -1R, or less if the stop had been moved closer, measured against the ORIGINAL risk', () => {
    expect(R({ result: 'sl_hit' })).toBe(-1);
    expect(R({ result: 'sl_hit', stop_loss: 95 }, [{ created_at: T('2026-02-10T12:01:00Z'), changes: { stopLoss: { from: 90, to: 95 } } }])).toBe(-0.5);
    expect(R({ direction: 'sell', entry: 100, stop_loss: 110, take_profit_1: 80, result: 'sl_hit' })).toBe(-1);
  });
  it('breakeven is 0R', () => expect(R({ result: 'breakeven' })).toBe(0));
  it('is not stated when it cannot be: manual closes, no outcome, open, cancelled, expired, a changed entry, or no risk', () => {
    for (const o of [{ result: 'closed_manual', pips: 30 }, { result: 'closed_manual' }, { status: 'active' }, { result: 'cancelled' }, { result: 'expired' }, { result: null }] as Partial<SignalRow>[]) expect(R(o), JSON.stringify(o)).toBeNull();
    expect(R({ result: 'tp_hit', tp_level: 1, entry: 101 }, [{ created_at: T('2026-02-10T12:01:00Z'), changes: { entry: { from: 100, to: 101 } } }])).toBeNull();
    expect(R({ result: 'sl_hit', stop_loss: 100 })).toBeNull();
  });
});

describe('summary', () => {
  it('averages planned R over everything published, and realized R only over scored signals whose R can be stated, saying how many were left out', () => {
    const items = [
      ev({ result: 'tp_hit', tp_level: 2 }), ev({ result: 'sl_hit' }), ev({ result: 'breakeven' }),
      ev({ result: 'closed_manual', pips: 25 }), // a win, but no exit price: its R is not stated
      ev({ status: 'active' }), ev({ result: 'cancelled' }),
    ];
    const s = summarize(items);
    expect(s.plannedRR).toEqual({ value: 2, n: 6 }); // everything published, open ones included: no hindsight
    expect(s.realizedR).toEqual({ value: 0.67, n: 3, unavailable: 1 }); // (3 - 1 + 0) / 3
    expect(s.win).toBe(2);
  });
  it('is empty and honest with no signals', () => {
    expect(summarize([])).toMatchObject({ eligible: 0, winRate: null, plannedRR: { value: null, n: 0 }, realizedR: { value: null, n: 0, unavailable: 0 }, inconsistent: 0, corrected: 0 });
  });
  it('reports (rather than hides) records whose pips contradict their result, and corrected outcomes', () => {
    const s = summarize([ev({ result: 'tp_hit', tp_level: 1, pips: -5 }), ev({ result: 'sl_hit', pips: 9 }), ev({ result: 'tp_hit', tp_level: 1, pips: 5 }, [], true)]);
    expect(s).toMatchObject({ inconsistent: 2, corrected: 1 });
  });
  it('treats legacy rows with missing prices without failing', () => {
    const s = summarize([ev({ take_profit_1: null, result: 'tp_hit', tp_level: 1 }), ev({ stop_loss: 100, result: 'sl_hit' })]);
    expect(s.eligible).toBe(2);
    expect(s.plannedRR.n).toBe(0);
    expect(s.realizedR).toMatchObject({ n: 0, unavailable: 2 });
  });
});

describe('grouping', () => {
  it('groups by month in UTC at the boundaries, and every group adds up to the whole', () => {
    const items = [
      ev({ created_at: T('2026-01-31T23:59:59Z'), result: 'tp_hit', tp_level: 1 }), ev({ created_at: T('2026-02-01T00:00:00Z'), result: 'sl_hit' }), ev({ created_at: T('2026-02-15T10:00:00Z'), status: 'active' }),
    ];
    const g = groupBy(items, (e) => monthOf(e.signal.created_at), (a, b) => a.key.localeCompare(b.key));
    expect(g.map((x) => [x.key, x.eligible])).toEqual([['2026-01', 1], ['2026-02', 2]]);
    expect(g.reduce((n, x) => n + x.eligible, 0)).toBe(items.length);
    expect(g[1]).toMatchObject({ loss: 1, open: 1, scored: 1, winRate: 0 });
  });
});

describe('methodology', () => {
  it('defines every outcome bucket, the win-rate denominator, the assumptions and what is not calculated', () => {
    expect(METHODOLOGY.outcomes.map((o) => o.key)).toEqual(['win', 'loss', 'breakeven', 'unscored', 'open', 'cancelled', 'expired']);
    expect(METHODOLOGY.winRate.formula).toMatch(/wins ÷ \(wins \+ losses \+ breakevens\)/);
    expect(METHODOLOGY.minScored).toBe(MIN_SCORED);
    expect(METHODOLOGY.realizedR.assumptions.join(' ')).toMatch(/spread and slippage/);
    expect(METHODOLOGY.notCalculated.join(' ')).toMatch(/pips/);
    expect(METHODOLOGY.disclaimer).toMatch(/does not guarantee future results/);
    expect(METHODOLOGY.summary).toMatch(/not independently audited/);
  });
});
