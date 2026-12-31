import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, evaluate, outcome, plannedRiskMinor, type Data, type Deal, type Position, type Rules } from '../src/academy/challengeRules.js';
import { buildQuestion, grade, publicQuestion, snapshotQuestions } from '../src/academy/grading.js';

const START = '2026-03-01T00:00:00.000Z';
const at = (day: number, hhmm: string) => new Date(Date.parse(`2026-03-01T${hhmm}:00Z`) + (day - 1) * 86_400_000).toISOString();

/** Synthetic data: one trade a day, 1.00 lot EURUSD with a 10 pip ($100) stop, closed after 5 minutes. */
function trade(day: number, profitMinor: number, over: Partial<Position> = {}): { deals: Deal[]; position: Position } {
  const id = over.positionId ?? `p${day}`; const opened = over.openedAt ?? at(day, '10:00'); const closed = over.closedAt === undefined ? at(day, '10:05') : over.closedAt;
  const deal = (ticket: string, time: string, entry: 'in' | 'out', p: number): Deal => ({ ticket, positionId: id, time, type: 'buy', entry, profitMinor: p, commissionMinor: 0, swapMinor: 0, feeMinor: 0 });
  return {
    deals: [deal(`${id}-in`, opened, 'in', 0), ...(closed ? [deal(`${id}-out`, closed, 'out', profitMinor)] : [])],
    position: {
      positionId: id, symbol: 'EURUSD', direction: 'buy', openedAt: opened, closedAt: closed, volume: '1.00', entryPrice: '1.10000', exitPrice: null,
      stopLoss: '1.09900', takeProfit: null, stopHistory: [{ at: opened, stopLoss: '1.09900' }], stopHistoryComplete: true, tickSize: '0.00001', tickValue: '1.00', ...over,
    },
  };
}
function data(trades: ReturnType<typeof trade>[], extra: Partial<Data> = {}): Data {
  const deals = trades.flatMap((t) => t.deals);
  const balance = 1_000_000 + deals.reduce((s, d) => s + d.profitMinor + d.commissionMinor + d.swapMinor + d.feeMinor, 0);
  return { deals, positions: trades.map((t) => t.position), samples: [], currentBalanceMinor: balance, currentEquityMinor: balance, asOf: at(40, '00:00'), ...extra };
}
const run = (d: Data, rules: Rules = DEFAULT_RULES) => {
  const r = evaluate(rules, d, START);
  return { ...r, ...outcome(rules, r.metrics, r.findings), names: r.findings.map((f) => f.rule) };
};
// Short trades close within 5 minutes, inside the 15 minute coverage limit, so no samples are needed.
const twenty = (profit = 4_000) => Array.from({ length: 20 }, (_, i) => trade(i + 1, profit));

describe('challenge evaluation', () => {
  it('passes only when the target, 20 days and every rule are met', () => {
    expect(run(data(twenty()))).toMatchObject({ status: 'passed', metrics: { tradingDays: 20, realizedMinor: 80_000 } });
    expect(run(data(twenty(3_999))).status).toBe('in_progress');
    expect(run(data(twenty(5_000).slice(0, 19))).status).toBe('in_progress'); // target alone is not a pass
  });
  it('does not pass with a position still open', () => {
    const open = trade(21, 0, { closedAt: null });
    expect(run(data([...twenty(), open], { asOf: at(21, '10:01') })).status).toBe('in_progress');
  });
  it('counts floating losses against the daily limit; reaching it exactly is allowed', () => {
    const sample = (equityMinor: number) => data([trade(1, 0)], { samples: [{ at: at(1, '10:02'), balanceMinor: 1_000_000, equityMinor }] });
    expect(run(sample(970_000)).names).toEqual([]);
    expect(run(sample(969_999))).toMatchObject({ status: 'failed', names: ['daily_loss'] });
  });
  it('measures the daily loss from the previous day’s higher balance or equity, in the chosen time zone', () => {
    const d = data([trade(1, 0)], { samples: [{ at: at(1, '14:00'), balanceMinor: 1_000_000, equityMinor: 1_020_000 }, { at: at(1, '16:00'), balanceMinor: 989_000, equityMinor: 989_000 }, { at: at(2, '08:00'), balanceMinor: 989_000, equityMinor: 989_000 }] });
    expect(run(d).names).not.toContain('daily_loss'); // same UTC day: 11,000 below the 1,000,000 start
    // In Tokyo 16:00 UTC is already the next day, whose reference is the 1,020,000 reading.
    expect(run(d, { ...DEFAULT_RULES, timezone: 'Asia/Tokyo' }).names).toContain('daily_loss');
  });
  it('records an overall breach that the account later recovers from (static and trailing)', () => {
    const samples = [1, 2, 3].map((n) => ({ at: at(n, '12:00'), balanceMinor: [975_000, 950_000, 939_999][n - 1]!, equityMinor: [975_000, 950_000, 939_999][n - 1]! }));
    expect(run(data([], { samples, currentBalanceMinor: 1_000_000 })).names).toContain('overall_loss');
    const up = data([], { samples: [{ at: at(1, '12:00'), balanceMinor: 1_050_000, equityMinor: 1_050_000 }, { at: at(2, '12:00'), balanceMinor: 1_025_000, equityMinor: 1_025_000 }, { at: at(3, '12:00'), balanceMinor: 989_000, equityMinor: 989_000 }] });
    expect(run(up).names).not.toContain('overall_loss');
    expect(run(up, { ...DEFAULT_RULES, overallMode: 'trailing' }).names).toContain('overall_loss');
  });
  it('includes commission and swap, and treats deposits as a breach', () => {
    const t = trade(1, -29_000); t.deals[0]!.commissionMinor = -700; t.deals[1]!.swapMinor = -301;
    expect(run(data([t])).names).toContain('daily_loss');
    const dep: Deal = { ticket: 'd', positionId: null, time: at(1, '09:00'), type: 'balance', entry: null, profitMinor: 50_000, commissionMinor: 0, swapMinor: 0, feeMinor: 0 };
    const d = data([trade(1, 0)]); d.deals.push(dep); d.currentBalanceMinor += 50_000; d.currentEquityMinor += 50_000;
    expect(run(d).names).toContain('balance_operation');
  });
  it('calculates risk from entry, stop, volume and tick value, rounding up', () => {
    const p = trade(1, 0).position;
    expect(plannedRiskMinor(p, '1.09900')).toBe(10_000);
    expect(plannedRiskMinor(p, '1.10100')).toBe(0);
    expect(plannedRiskMinor({ ...p, tickValue: null }, '1.099')).toBeNull();
    expect(run(data([trade(1, 0)])).names).toEqual([]);
    expect(run(data([trade(1, 0, { volume: '1.01' })])).names).toContain('risk_per_trade');
  });
  it('adds up positions on the same symbol and direction, and keeps the widest stop', () => {
    const a = trade(1, 0, { positionId: 'a', volume: '0.60' }); const b = trade(1, 0, { positionId: 'b', volume: '0.60', openedAt: at(1, '10:01') });
    expect(run(data([a, b])).names).toEqual(['risk_per_trade']);
    const tightened = trade(1, 0, { stopHistory: [{ at: at(1, '10:00'), stopLoss: '1.09800' }, { at: at(1, '10:02'), stopLoss: '1.09950' }] });
    expect(run(data([tightened])).names).toContain('risk_per_trade');
  });
  it('flags a missing, late or removed stop and does not count that day', () => {
    for (const history of [[], [{ at: at(1, '10:03'), stopLoss: '1.09900' }], [{ at: at(1, '10:00'), stopLoss: '1.09900' }, { at: at(1, '10:02'), stopLoss: null }]]) {
      const r = run(data([trade(1, 0, { stopHistory: history })]));
      expect(r.names).toContain('stop_loss');
      expect(r.status).toBe('failed');
      expect(r.metrics.tradingDays).toBe(0);
    }
  });
  it('does not fail a student over a late stop the feed cannot prove', () => {
    const r = run(data([trade(1, 0, { stopHistory: [{ at: at(1, '10:04'), stopLoss: '1.09900' }], stopHistoryComplete: false })]));
    expect(r).toMatchObject({ status: 'in_progress', reviewRequired: true, names: ['stop_history_unverified'] });
  });
  it('holds for review, never passes, when data is incomplete', () => {
    const cases = [
      [trade(1, 4_000, { stopHistoryComplete: false }), 'stop_history_unverified'],
      [trade(1, 4_000, { tickValue: null }), 'risk_unverified'],
      [trade(1, 4_000, { closedAt: at(1, '11:00') }), 'equity_coverage'],
    ] as const;
    for (const [first, rule] of cases) {
      const r = run(data([first, ...twenty().slice(1)]));
      expect(r.names).toContain(rule);
      expect(r).toMatchObject({ status: 'in_progress', reviewRequired: true });
    }
    expect(run(data(twenty(), { currentBalanceMinor: 1_090_000, currentEquityMinor: 1_090_000 })).names).toContain('reconciliation');
  });
});

describe('grading', () => {
  const q = (over: Record<string, unknown>) => buildQuestion({ type: 'single', prompt: 'Q?', explanation: 'why', topic: 'risk', points: 2, partialCredit: false, options: [], accepted: [], ...over } as never);
  const multi = q({ type: 'multiple', partialCredit: true, options: [{ text: 'a', correct: true }, { text: 'b', correct: true }, { text: 'c' }] });
  const short = q({ type: 'short', accepted: ['Stop  Loss'] });
  const match = q({ type: 'matching', partialCredit: true, options: [{ text: 'x', match: '1' }, { text: 'y', match: '2' }] });
  const [a, b, c] = multi.options.map((o) => o.id) as [string, string, string];
  it('scores points with partial credit and takes the pass mark as given', () => {
    const r = grade([multi, short, match], { [multi.id]: [a], [short.id]: ' stop loss ', [match.id]: { [match.options[0]!.id]: '1', [match.options[1]!.id]: '1' } }, 67);
    expect(r).toMatchObject({ scoreBp: 6666, passed: false }); // 1 + 2 + 1 of 6
    expect(grade([multi], { [multi.id]: [a, b] }, 100).passed).toBe(true);
    expect(grade([multi], { [multi.id]: [a, b, c] }, 60).scoreBp).toBe(5000); // a wrong choice costs one
    expect(grade([multi], {}, 1).passed).toBe(false);
  });
  it('never sends answer keys to the browser', () => {
    const sent = JSON.stringify(snapshotQuestions([multi, short, match], { shuffleQuestions: true, shuffleOptions: true, questionCount: null }).map(publicQuestion));
    for (const word of ['correct', 'accepted', 'explanation', 'why', 'Stop  Loss']) expect(sent).not.toContain(word);
    expect(sent).not.toContain('"match":');
  });
});
