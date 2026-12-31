import { z } from 'zod';

export const EMOTIONS = ['calm', 'confident', 'neutral', 'excited', 'anxious', 'frustrated', 'fearful'] as const;
export const ENTRY_KINDS = ['trade', 'day', 'week', 'general'] as const;
export const GOAL_STATUSES = ['active', 'achieved', 'missed', 'paused'] as const;

export const idSchema = z.string().uuid();
/** A real calendar date, kept as text (YYYY-MM-DD). */
export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((s) => {
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'Not a real date');

const text = (max: number) => z.string().trim().max(max);
const TEXT_FIELDS = {
  title: text(120), strategy: text(120), reason: text(2000), wentWell: text(2000), wentWrong: text(2000), lessons: text(2000), improve: text(2000), notes: text(5000),
};
const emotion = z.enum(EMOTIONS).nullable();

const entryBase = {
  marketConditions: text(2000).default(''), followedPlan: z.boolean().nullable().default(null),
  title: TEXT_FIELDS.title.default(''), strategy: TEXT_FIELDS.strategy.default(''), reason: TEXT_FIELDS.reason.default(''),
  emotionBefore: emotion.default(null), emotionAfter: emotion.default(null),
  wentWell: TEXT_FIELDS.wentWell.default(''), wentWrong: TEXT_FIELDS.wentWrong.default(''), lessons: TEXT_FIELDS.lessons.default(''),
  improve: TEXT_FIELDS.improve.default(''), notes: TEXT_FIELDS.notes.default(''),
};
const hasContent = (v: Record<string, unknown>) =>
  ['marketConditions', 'title', 'strategy', 'reason', 'wentWell', 'wentWrong', 'lessons', 'improve', 'notes'].some((k) => typeof v[k] === 'string' && (v[k] as string).length > 0) || v.emotionBefore || v.emotionAfter;

export const createEntrySchema = z.strictObject({
  kind: z.enum(ENTRY_KINDS),
  tradeId: idSchema.nullable().optional(),
  periodStart: dateOnly.nullable().optional(),
  periodEnd: dateOnly.nullable().optional(),
  ...entryBase,
}).superRefine((v, ctx) => {
  const need = (path: string, msg: string) => ctx.addIssue({ code: 'custom', path: [path], message: msg });
  if (v.kind === 'trade' && !v.tradeId) need('tradeId', 'Choose the trade this entry is about');
  if (v.kind !== 'trade' && v.tradeId) need('tradeId', 'Only a trade entry is linked to a trade');
  if (v.kind === 'day' && !v.periodStart) need('periodStart', 'Choose the day');
  if (v.kind === 'week' && (!v.periodStart || !v.periodEnd)) need('periodStart', 'Choose the first and last day of the period');
  if (v.periodStart && v.periodEnd && v.periodEnd < v.periodStart) need('periodEnd', 'The end cannot be before the start');
  if (!hasContent(v)) need('notes', 'Write something first');
});

export const updateEntrySchema = z.strictObject({
  periodStart: dateOnly.nullable(), periodEnd: dateOnly.nullable(), marketConditions: text(2000), followedPlan: z.boolean().nullable(),
  title: TEXT_FIELDS.title, strategy: TEXT_FIELDS.strategy, reason: TEXT_FIELDS.reason, emotionBefore: emotion, emotionAfter: emotion,
  wentWell: TEXT_FIELDS.wentWell, wentWrong: TEXT_FIELDS.wentWrong, lessons: TEXT_FIELDS.lessons, improve: TEXT_FIELDS.improve, notes: TEXT_FIELDS.notes,
}).partial().refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const entryListSchema = z.object({
  kind: z.enum(ENTRY_KINDS).optional(),
  tradeId: idSchema.optional(),
  from: dateOnly.optional(), to: dateOnly.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const createGoalSchema = z.strictObject({
  title: z.string().trim().min(1, 'Give the goal a title').max(120),
  description: text(1000).default(''),
  unit: text(30).default(''),
  targetValue: z.number().positive().max(1e9).nullable().default(null),
  startDate: dateOnly,
  endDate: dateOnly.nullable().default(null),
}).refine((v) => !v.endDate || v.endDate >= v.startDate, { path: ['endDate'], message: 'The end cannot be before the start' });

export const updateGoalSchema = z.strictObject({
  title: z.string().trim().min(1).max(120), description: text(1000), unit: text(30),
  targetValue: z.number().positive().max(1e9).nullable(), startDate: dateOnly, endDate: dateOnly.nullable(),
  status: z.enum(GOAL_STATUSES), reflection: text(2000),
}).partial().refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const progressSchema = z.strictObject({ value: z.number().min(0).max(1e9), note: text(300).default('') });

export const rangeSchema = z.object({
  from: dateOnly.optional(), to: dateOnly.optional(),
  accountId: idSchema.optional(),
  by: z.enum(['day', 'week', 'month']).default('day'),
}).refine((v) => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'The end cannot be before the start' });

export const tradeListSchema = z.object({
  from: dateOnly.optional(), to: dateOnly.optional(), accountId: idSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const calendarSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'),
  accountId: idSchema.optional(),
});
