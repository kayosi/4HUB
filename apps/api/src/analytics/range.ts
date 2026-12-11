import { z } from 'zod';
import { dateField } from '../signals/schemas.js';
import { badRequest } from '../errors.js';

/**
 * ONE date rule for every analytics report: all dates are UTC calendar days, `from` and `to` are both included in full,
 * a report covers at most a year, and it never extends into the future (no empty future buckets pretending to be data).
 */
export const MAX_RANGE_DAYS = 366;
export const DEFAULT_RANGE_DAYS = 30;
const DAY_MS = 86_400_000;
export const INTERVALS = ['day', 'month'] as const;
export type Interval = (typeof INTERVALS)[number];

export const rangeShape = { from: dateField.optional(), to: dateField.optional(), interval: z.enum(INTERVALS).optional() };

export interface Bucket { key: string; start: Date; end: Date }
export interface Range {
  /** Inclusive UTC midnight of the first day. */
  from: Date;
  /** Exclusive: UTC midnight after the last day. */
  toExclusive: Date;
  /** Last included day, YYYY-MM-DD. */
  toDay: string;
  days: number;
  interval: Interval;
  buckets: Bucket[];
}

const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const day = (d: Date) => d.toISOString().slice(0, 10);

export function buildRange(now: Date, q: { from?: Date | undefined; to?: Date | undefined; interval?: Interval | undefined }): Range {
  const today = startOfDay(now);
  const to = q.to ?? today;
  if (to.getTime() > today.getTime()) throw badRequest('The end date cannot be in the future');
  const from = q.from ?? new Date(to.getTime() - (DEFAULT_RANGE_DAYS - 1) * DAY_MS);
  if (from.getTime() > to.getTime()) throw badRequest('The start date must not be after the end date');
  const toExclusive = new Date(to.getTime() + DAY_MS);
  const days = Math.round((toExclusive.getTime() - from.getTime()) / DAY_MS);
  if (days > MAX_RANGE_DAYS) throw badRequest(`Choose a range of at most ${MAX_RANGE_DAYS} days`);
  // Day buckets are only readable for short ranges; longer ranges roll up to months. An explicit choice is honoured when it is sane.
  const interval: Interval = q.interval ?? (days <= 92 ? 'day' : 'month');
  if (interval === 'day' && days > 92) throw badRequest('Daily detail is limited to ranges of at most 92 days; use monthly');
  const buckets: Bucket[] = [];
  if (interval === 'day') {
    for (let t = from.getTime(); t < toExclusive.getTime(); t += DAY_MS) buckets.push({ key: day(new Date(t)), start: new Date(t), end: new Date(t + DAY_MS) });
  } else {
    let start = from;
    while (start.getTime() < toExclusive.getTime()) {
      const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
      const end = next.getTime() < toExclusive.getTime() ? next : toExclusive; // the first and last month may be partial: they are clipped to the range
      buckets.push({ key: start.toISOString().slice(0, 7), start, end });
      start = end;
    }
  }
  return { from, toExclusive, toDay: day(to), days, interval, buckets };
}

export const describeRange = (r: Range) => ({ from: day(r.from), to: r.toDay, days: r.days, interval: r.interval, timezone: 'UTC' as const });
