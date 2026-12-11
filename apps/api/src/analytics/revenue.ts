import type { Db } from '../db/index.js';
import { subscriberCounts } from '../billing/stats.js';
import { bucketed, fill } from './series.js';
import type { Range } from './range.js';

const n = (v: unknown) => Number(v ?? 0);
/** A payment counts as revenue only once it has been verified as paid. Refunded states keep their original paid date. */
const PAID = "p.status in ('succeeded', 'partially_refunded', 'refunded') and p.paid_at is not null";

export async function revenueReport(db: Db, now: Date, graceDays: number, range: Range) {
  const lo = range.from; const hi = range.toExclusive;
  // Totals per currency, split by what was bought and by payment method. One row per payment, so no event can be counted twice.
  const { rows } = await db.query<{ currency: string; provider: string; kind: string; gross: string; refunded: string; c: string; refunds: string }>(
    `select p.currency, p.provider, case when p.product_id is null then 'plan' else 'product' end as kind,
            sum(p.amount_minor) as gross, sum(p.refunded_minor) as refunded, count(*) as c, sum(case when p.refunded_minor > 0 then 1 else 0 end) as refunds
       from payments p where ${PAID} and p.paid_at >= $1 and p.paid_at < $2
      group by p.currency, p.provider, case when p.product_id is null then 'plan' else 'product' end`, [lo, hi]);
  const lines = rows.map((r) => ({ currency: r.currency, provider: r.provider, kind: r.kind, grossMinor: n(r.gross), refundedMinor: n(r.refunded), payments: n(r.c), refundedPayments: n(r.refunds) }));
  const fold = (key: (l: (typeof lines)[number]) => string, extra: (l: (typeof lines)[number]) => object) => {
    const m = new Map<string, { currency: string; grossMinor: number; refundedMinor: number; payments: number } & Record<string, unknown>>();
    for (const l of lines) {
      const k = key(l); const cur = m.get(k) ?? { currency: l.currency, ...extra(l), grossMinor: 0, refundedMinor: 0, payments: 0 };
      cur.grossMinor += l.grossMinor; cur.refundedMinor += l.refundedMinor; cur.payments += l.payments; m.set(k, cur);
    }
    return [...m.values()].map((t) => ({ ...t, netMinor: t.grossMinor - t.refundedMinor })).sort((a, b) => a.currency.localeCompare(b.currency) || b.grossMinor - a.grossMinor);
  };
  const totals = fold((l) => l.currency, () => ({})).map((t) => ({ ...t, refundedPayments: lines.filter((l) => l.currency === t.currency).reduce((s, l) => s + l.refundedPayments, 0) }));

  // Revenue over time, one series per currency.
  const rev = await bucketed(db, range, { source: 'payments p', time: 'p.paid_at', where: PAID, groups: ['p.currency'], measures: { gross: 'sum(p.amount_minor)', refunded: 'sum(p.refunded_minor)', payments: 'count(*)' } });
  const currencies = [...new Set(rev.map((r) => r.group.currency!))].sort();
  const series = currencies.map((currency) => ({
    currency,
    points: fill(range, rev.filter((r) => r.group.currency === currency), ['gross', 'refunded', 'payments'] as const)
      .map((p) => ({ bucket: p.bucket, start: p.start, end: p.end, grossMinor: p.gross, refundedMinor: p.refunded, netMinor: p.gross - p.refunded, payments: p.payments })),
  }));

  // Everything that was started in the range, by outcome. Only the 'succeeded' family above is revenue.
  const att = (await db.query<{ status: string; c: string }>('select status, count(*) as c from payments where created_at >= $1 and created_at < $2 group by status', [lo, hi])).rows;
  const by = Object.fromEntries(att.map((r) => [r.status, n(r.c)])) as Record<string, number>;
  const attempts = { succeeded: n(by.succeeded) + n(by.partially_refunded) + n(by.refunded), failed: n(by.failed), cancelled: n(by.cancelled), pending: n(by.pending), started: att.reduce((s, r) => s + n(r.c), 0) };

  const fresh = await bucketed(db, range, { source: 'subscriptions s', time: 's.created_at', groups: ['s.source'], measures: { n: 'count(*)' } });
  const newSubscriptions = fill(range, fresh, ['n'] as const).map((p, i) => ({
    bucket: p.bucket, start: p.start, end: p.end,
    paid: fresh.filter((r) => r.bucket === i && r.group.source === 'payment').reduce((s, r) => s + (r.values.n ?? 0), 0),
    granted: fresh.filter((r) => r.bucket === i && r.group.source === 'admin_grant').reduce((s, r) => s + (r.values.n ?? 0), 0),
  }));
  const states = await subscriberCounts(db, now, graceDays);

  return {
    totals,
    byProvider: fold((l) => `${l.currency}|${l.provider}`, (l) => ({ provider: l.provider })),
    bySource: fold((l) => `${l.currency}|${l.kind}`, (l) => ({ kind: l.kind })),
    series,
    attempts,
    subscriptions: { new: newSubscriptions.reduce((s, p) => s + p.paid + p.granted, 0), series: newSubscriptions, states: states.subscribers, plans: states.breakdown },
  };
}
