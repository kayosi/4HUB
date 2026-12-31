/**
 * The Demo Challenge evaluation: a pure function of the rules and the broker data. METHODOLOGY is the written form of the code
 * below and is shown to students; change them together. Money is integer minor units. Prices, volumes and contract figures are
 * decimal strings and are multiplied as scaled BigInts, never as floats.
 */
export interface Rules {
  currency: string; startingBalanceMinor: number; profitTargetBps: number; dailyLossBps: number; overallLossBps: number;
  riskPerTradeBps: number; stopRequired: boolean; stopGraceSeconds: number; minTradingDays: number; timezone: string;
  overallMode: 'static' | 'trailing'; maxSampleGapMinutes: number;
  retry: { enabled: boolean; maxAttempts: number | null; waitDays: number; newAccountRequired: boolean; examRetakeRequired: boolean };
}

export const DEFAULT_RULES: Rules = {
  currency: 'USD', startingBalanceMinor: 1_000_000, profitTargetBps: 800, dailyLossBps: 300, overallLossBps: 600, riskPerTradeBps: 100,
  stopRequired: true, stopGraceSeconds: 60, minTradingDays: 20, timezone: 'UTC', overallMode: 'static', maxSampleGapMinutes: 15,
  // No retry entitlement is assumed: an administrator switches retries on.
  retry: { enabled: false, maxAttempts: null, waitDays: 0, newAccountRequired: true, examRetakeRequired: false },
};

export interface Deal {
  ticket: string; positionId: string | null; time: string; type: 'buy' | 'sell' | 'balance' | 'other'; entry: 'in' | 'out' | 'inout' | 'out_by' | null;
  profitMinor: number; commissionMinor: number; swapMinor: number; feeMinor: number;
}
export interface Position {
  positionId: string; symbol: string; direction: 'buy' | 'sell'; openedAt: string; closedAt: string | null;
  /** Total volume ever entered and its volume-weighted entry price. */
  volume: string; entryPrice: string; exitPrice: string | null; stopLoss: string | null; takeProfit: string | null;
  /** Every observed stop value, oldest first (null = no stop at that moment). */
  stopHistory: { at: string; stopLoss: string | null }[]; stopHistoryComplete: boolean;
  tickSize: string | null; /** Loss value of one tick for one lot, in account currency. */ tickValue: string | null;
}
export interface Sample { at: string; balanceMinor: number; equityMinor: number }
export interface Data { deals: Deal[]; positions: Position[]; samples: Sample[]; currentBalanceMinor: number; currentEquityMinor: number; asOf: string }

export interface Finding { rule: string; ref: string; occurredAt: string; observed: string; allowed: string; explanation: string; status: 'confirmed' | 'review' }

const SCALE = 100_000_000n;
export function scaled(s: string): bigint {
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,12}))?$/.exec(s);
  if (!m) throw new Error(`not a decimal: ${s}`);
  const v = BigInt(m[2]!) * SCALE + BigInt((m[3] ?? '').padEnd(8, '0').slice(0, 8));
  return m[1] ? -v : v;
}

/** Money lost if the stop is hit, in minor units, rounded UP. 0 when the stop locks in breakeven or better. */
export function plannedRiskMinor(p: Pick<Position, 'direction' | 'entryPrice' | 'volume' | 'tickSize' | 'tickValue'>, stop: string): number | null {
  if (!p.tickSize || !p.tickValue || scaled(p.tickSize) <= 0n) return null;
  const diff = p.direction === 'buy' ? scaled(p.entryPrice) - scaled(stop) : scaled(stop) - scaled(p.entryPrice);
  if (diff <= 0n) return 0;
  const num = diff * scaled(p.tickValue) * scaled(p.volume) * 100n;
  const den = scaled(p.tickSize) * SCALE * SCALE;
  return Number((num + den - 1n) / den);
}

export const bps = (base: number, v: number) => Math.floor((base * v) / 10_000);
const money = (m: number) => (m / 100).toFixed(2);

export function dayIn(timezone: string): (iso: string) => string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (iso) => f.format(new Date(iso));
}

const net = (d: Deal) => d.profitMinor + d.commissionMinor + d.swapMinor + d.feeMinor;
const isTrade = (d: Deal) => d.type === 'buy' || d.type === 'sell';

export function evaluate(rules: Rules, data: Data, startedAt: string) {
  const B = rules.startingBalanceMinor;
  const day = dayIn(rules.timezone);
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, 'status'>, status: Finding['status'] = 'confirmed') => {
    if (!findings.some((x) => x.rule === f.rule && x.ref === f.ref)) findings.push({ ...f, status });
  };
  const deals = [...data.deals].sort((a, b) => a.time.localeCompare(b.time) || a.ticket.localeCompare(b.ticket));
  const positions = [...data.positions].sort((a, b) => a.openedAt.localeCompare(b.openedAt));

  for (const d of deals.filter((x) => !isTrade(x))) {
    add({ rule: d.type === 'balance' ? 'balance_operation' : 'unclassified_operation', ref: d.ticket, occurredAt: d.time, observed: money(net(d)), allowed: '0.00',
      explanation: d.type === 'balance' ? 'Deposits and withdrawals are not allowed during a challenge.' : 'The broker posted an adjustment that is not a trade. An administrator must check it.' },
    d.type === 'balance' ? 'confirmed' : 'review');
  }

  // ---- money timeline: broker equity samples plus the balance after every deal
  let running = B;
  const points: { at: string; balance: number; low: number; high: number; sample: boolean }[] = deals.map((d) => {
    running += net(d);
    return { at: d.time, balance: running, low: running, high: running, sample: false };
  });
  const current: Sample = { at: data.asOf, balanceMinor: data.currentBalanceMinor, equityMinor: data.currentEquityMinor };
  for (const s of [...data.samples, current]) {
    points.push({ at: s.at, balance: s.balanceMinor, low: Math.min(s.balanceMinor, s.equityMinor), high: Math.max(s.balanceMinor, s.equityMinor), sample: true });
  }
  points.sort((a, b) => a.at.localeCompare(b.at));
  if (Math.abs(running - data.currentBalanceMinor) > 1) {
    add({ rule: 'reconciliation', ref: day(data.asOf), occurredAt: data.asOf, observed: money(data.currentBalanceMinor), allowed: money(running),
      explanation: 'The broker balance does not match the deal history, so some activity may be missing.' }, 'review');
  }

  const dailyLimit = bps(B, rules.dailyLossBps); const overallLimit = bps(B, rules.overallLossBps);
  let today = ''; let reference = B; let carried = B; let peak = B; let lowest = B; let worstDaily = 0; let worstDrawdown = 0; let todayLoss = 0;
  for (const p of points) {
    const d = day(p.at);
    if (d !== today) { today = d; reference = carried; todayLoss = 0; }
    const loss = reference - p.low;
    todayLoss = Math.max(todayLoss, loss); worstDaily = Math.max(worstDaily, loss); lowest = Math.min(lowest, p.low);
    const anchor = rules.overallMode === 'trailing' ? peak : B;
    worstDrawdown = Math.max(worstDrawdown, anchor - p.low);
    if (loss > dailyLimit) add({ rule: 'daily_loss', ref: d, occurredAt: p.at, observed: money(loss), allowed: money(dailyLimit), explanation: `Lowest balance or equity on ${d} fell more than the daily limit below the day's starting value (${money(reference)}).` });
    if (anchor - p.low > overallLimit) add({ rule: 'overall_loss', ref: 'overall', occurredAt: p.at, observed: money(anchor - p.low), allowed: money(overallLimit), explanation: `Balance or equity fell to ${money(p.low)}, beyond the overall loss limit measured from ${money(anchor)}.` });
    peak = Math.max(peak, p.high);
    carried = p.sample ? p.high : p.balance;
  }

  // ---- equity coverage: with a position open, silence longer than the allowed gap means floating losses could have been missed
  const sampleTimes = [...data.samples.map((s) => Date.parse(s.at)), Date.parse(data.asOf)].sort((a, b) => a - b);
  const gap = rules.maxSampleGapMinutes * 60_000;
  for (const p of positions) {
    const from = Date.parse(p.openedAt); const to = Date.parse(p.closedAt ?? data.asOf);
    const marks = [from, ...sampleTimes.filter((t) => t > from && t < to), to];
    if (marks.some((t, i) => i > 0 && t - marks[i - 1]! > gap)) {
      add({ rule: 'equity_coverage', ref: p.positionId, occurredAt: p.openedAt, observed: 'gap in equity data', allowed: `${rules.maxSampleGapMinutes} minutes`,
        explanation: `Equity was not observed often enough while ${p.symbol} was open.` }, 'review');
    }
  }

  // ---- stop loss and risk, per position and per same-symbol, same-direction group
  const riskLimit = bps(B, rules.riskPerTradeBps);
  const risks = new Map<string, number>();
  let protectedTrades = 0;
  for (const p of positions) {
    const history = [...p.stopHistory].sort((a, b) => a.at.localeCompare(b.at));
    const first = history.find((h) => h.stopLoss !== null);
    const graceEnd = Date.parse(p.openedAt) + rules.stopGraceSeconds * 1000;
    const stillWaiting = !p.closedAt && Date.parse(data.asOf) <= graceEnd;
    let ok = true;
    const breach = (at: string, observed: string, explanation: string) => { ok = false; add({ rule: 'stop_loss', ref: p.positionId, occurredAt: at, observed, allowed: 'stop loss on every trade', explanation }); };
    if (rules.stopRequired) {
      // Missing or late is only provable from a complete history; otherwise the review finding below holds the result.
      if (!first) { if (!stillWaiting && p.stopHistoryComplete) breach(p.openedAt, 'no stop loss', `${p.symbol} never had a stop loss.`); }
      else if (p.stopHistoryComplete && Date.parse(first.at) > graceEnd) breach(p.openedAt, 'stop added late', `${p.symbol} had no stop loss for more than ${rules.stopGraceSeconds} seconds after opening.`);
      else if (history.some((h) => h.at > first.at && h.stopLoss === null)) breach(history.find((h) => h.at > first.at && h.stopLoss === null)!.at, 'stop removed', `The stop loss on ${p.symbol} was removed.`);
      if (!p.stopHistoryComplete) add({ rule: 'stop_history_unverified', ref: p.positionId, occurredAt: p.openedAt, observed: 'incomplete stop history', allowed: 'complete history', explanation: `The broker feed cannot show every stop-loss change on ${p.symbol}.` }, 'review');
    }
    if (first) protectedTrades++;
    // The widest stop ever observed decides the risk: tightening later does not undo it.
    const stops = history.flatMap((h) => (h.stopLoss === null ? [] : [h.stopLoss]));
    if (!stops.length) { if (rules.stopRequired && !ok) risks.set(p.positionId, 0); continue; }
    const each = stops.map((s) => plannedRiskMinor(p, s));
    if (each.some((r) => r === null)) {
      add({ rule: 'risk_unverified', ref: p.positionId, occurredAt: p.openedAt, observed: 'contract data missing', allowed: money(riskLimit), explanation: `Risk on ${p.symbol} cannot be calculated without tick size and tick value.` }, 'review');
      continue;
    }
    risks.set(p.positionId, Math.max(...(each as number[])));
  }
  for (const p of positions) {
    const group = positions.filter((o) => o.symbol === p.symbol && o.direction === p.direction && o.openedAt <= p.openedAt && (o.closedAt === null || o.closedAt > p.openedAt));
    const total = group.reduce((sum, o) => sum + (risks.get(o.positionId) ?? 0), 0);
    if (total > riskLimit) add({ rule: 'risk_per_trade', ref: p.positionId, occurredAt: p.openedAt, observed: money(total), allowed: money(riskLimit), explanation: `Planned loss on ${p.symbol} ${p.direction}${group.length > 1 ? ` across ${group.length} open positions` : ''} was above the limit per trade.` });
  }

  // ---- qualifying days: a new position opened that broke neither the stop nor the risk rule
  const bad = new Set(findings.filter((f) => f.rule === 'stop_loss' || f.rule === 'risk_per_trade').map((f) => f.ref));
  const days = new Set(deals.filter((d) => isTrade(d) && d.entry === 'in' && d.positionId && !bad.has(d.positionId) && d.time >= startedAt).map((d) => day(d.time)));

  const realized = deals.filter(isTrade).reduce((s, d) => s + net(d), 0);
  const target = bps(B, rules.profitTargetBps);
  const metrics = {
    startingBalanceMinor: B, balanceMinor: data.currentBalanceMinor, equityMinor: data.currentEquityMinor,
    realizedMinor: realized, floatingMinor: data.currentEquityMinor - data.currentBalanceMinor,
    targetMinor: target, dailyLimitMinor: dailyLimit, overallLimitMinor: overallLimit, riskLimitMinor: riskLimit,
    todayLossMinor: day(data.asOf) === today ? Math.max(0, todayLoss) : 0, worstDailyLossMinor: Math.max(0, worstDaily),
    drawdownMinor: Math.max(0, (rules.overallMode === 'trailing' ? peak : B) - Math.min(data.currentBalanceMinor, data.currentEquityMinor)),
    worstDrawdownMinor: Math.max(0, worstDrawdown), lowestMinor: lowest,
    tradingDays: days.size, minTradingDays: rules.minTradingDays, trades: positions.length,
    openPositions: positions.filter((p) => !p.closedAt).length, tradesWithStop: protectedTrades, asOf: data.asOf,
  };
  return { findings, metrics };
}

/** `open` = findings still standing (dismissed ones removed by the caller). A pass needs every condition at once. */
export function outcome(rules: Rules, m: ReturnType<typeof evaluate>['metrics'], open: Pick<Finding, 'status'>[]) {
  if (open.some((f) => f.status === 'confirmed')) return { status: 'failed' as const, reviewRequired: false };
  const met = m.realizedMinor >= bps(rules.startingBalanceMinor, rules.profitTargetBps) && m.tradingDays >= rules.minTradingDays && m.openPositions === 0;
  const review = open.some((f) => f.status === 'review');
  return { status: met && !review ? ('passed' as const) : ('in_progress' as const), reviewRequired: review };
}

export function methodology(r: Rules): string[] {
  const pct = (v: number) => `${v / 100}%`;
  return [
    `Percentages are of the starting balance (${r.currency} ${money(r.startingBalanceMinor)}), so the money limits do not grow or shrink with your account.`,
    `Profit target ${pct(r.profitTargetBps)} (${money(bps(r.startingBalanceMinor, r.profitTargetBps))}): counted on closed results after commission, swap and fees, with no position left open.`,
    `Daily loss ${pct(r.dailyLossBps)} (${money(bps(r.startingBalanceMinor, r.dailyLossBps))}): measured from the higher of balance or equity at the previous day's last reading, down to the lowest balance or equity during the day. Open (floating) losses count. Going over the limit fails; reaching it exactly does not.`,
    `The day resets at midnight in ${r.timezone}. A position held overnight counts its floating result in each day it is open.`,
    `Overall loss ${pct(r.overallLossBps)} (${money(bps(r.startingBalanceMinor, r.overallLossBps))}): ${r.overallMode === 'static' ? 'static, measured from the starting balance' : 'trailing, measured from the highest balance or equity reached'}.`,
    `Risk per trade ${pct(r.riskPerTradeBps)} (${money(bps(r.startingBalanceMinor, r.riskPerTradeBps))}): the loss at your widest observed stop, from average entry price, total volume and the instrument's tick value. Open positions on the same symbol in the same direction are added together.`,
    r.stopRequired ? `Every trade needs a stop loss within ${r.stopGraceSeconds} seconds of opening, and it may never be removed. Pending orders are judged when they fill.` : 'A stop loss is not required.',
    `${r.minTradingDays} qualifying days: a day counts when you open at least one new trade that follows the stop and risk rules. Holding or closing alone does not count.`,
    'Deposits and withdrawals are not allowed. Commission, swap and fees count against you.',
    `If the data is incomplete (for example no equity reading for more than ${r.maxSampleGapMinutes} minutes while a trade is open), the challenge is held for review. A technical problem is never recorded as a failure.`,
  ];
}
