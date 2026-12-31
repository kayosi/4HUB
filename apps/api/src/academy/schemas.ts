import { z } from 'zod';
import { youtubeIdFrom } from '../resources/youtube.js';
import { QUESTION_TYPES, questionProblem } from './grading.js';

export const id = z.string().uuid();
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const status = z.enum(['draft', 'published']);
const position = z.number().int().min(0).max(100_000);
const video = z.string().trim().max(300).refine((v) => v === '' || youtubeIdFrom(v) !== null, 'Enter a YouTube link').nullable();

export const answersSchema = z.strictObject({
  answers: z.record(z.string().max(64), z.union([z.string().max(500), z.array(z.string().max(16)).max(20), z.record(z.string().max(16), z.string().max(300))])),
});
export const connectSchema = z.strictObject({
  login: z.string().trim().regex(/^\d{3,12}$/, 'The MT5 account number is digits only'),
  server: z.string().trim().regex(/^[A-Za-z0-9 ._-]{2,64}$/, 'Enter the server name exactly as MT5 shows it'),
  investorPassword: z.string().min(4).max(64),
  consent: z.literal(true, { error: 'Confirm that you agree before connecting' }),
});

export const courseSchema = z.strictObject({
  title: text(3, 120), description: z.string().trim().max(500).default(''), level: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
  status: status.default('draft'), sortOrder: position.default(0),
});
export const moduleSchema = z.strictObject({ courseId: id, title: text(2, 120), position: position.default(0) });
export const lessonSchema = z.strictObject({
  moduleId: id, title: text(2, 120), content: z.string().trim().max(20_000).default(''), video: video.default(null),
  position: position.default(0), required: z.boolean().default(true), requiresAssessment: z.boolean().default(true), status: status.default('draft'),
});

const question = z.strictObject({
  id: id.optional(), type: z.enum(QUESTION_TYPES), prompt: text(3, 1000), explanation: z.string().trim().max(2000).default(''), topic: z.string().trim().max(80).default(''),
  points: z.number().int().min(1).max(100).default(1), partialCredit: z.boolean().default(false),
  options: z.array(z.strictObject({ text: text(1, 300), correct: z.boolean().optional(), match: text(1, 300).optional() })).max(12).default([]),
  accepted: z.array(text(1, 300)).max(20).default([]),
}).superRefine((q, ctx) => { const why = questionProblem(q); if (why) ctx.addIssue({ code: 'custom', path: ['options'], message: why }); });

export const assessmentSchema = z.strictObject({
  lessonId: id.nullable().default(null), courseId: id.nullable().default(null), status: status.default('draft'),
  settings: z.strictObject({
    // Deliberately no default: every assessment has the pass mark its author chose.
    passMark: z.number().int().min(1).max(100),
    maxAttempts: z.number().int().min(1).max(100).nullable().default(null), retryWaitMinutes: z.number().int().min(0).max(43_200).default(0),
    shuffleQuestions: z.boolean().default(false), shuffleOptions: z.boolean().default(false), review: z.enum(['score', 'topics', 'full']).default('topics'),
    durationMinutes: z.number().int().min(1).max(600).nullable().default(null), questionCount: z.number().int().min(1).max(200).nullable().default(null),
  }),
  questions: z.array(question).max(200),
}).refine((v) => (v.lessonId === null) !== (v.courseId === null), { path: ['lessonId'], message: 'Choose a lesson or a course (final exam)' })
  .refine((v) => v.status === 'draft' || v.questions.length > 0, { path: ['questions'], message: 'Add a question before publishing' });

const bps = z.number().int().min(1).max(10_000);
export const rulesSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/), startingBalanceMinor: z.number().int().min(10_000).max(100_000_000),
  profitTargetBps: bps, dailyLossBps: bps, overallLossBps: bps, riskPerTradeBps: bps,
  stopRequired: z.boolean(), stopGraceSeconds: z.number().int().min(0).max(3600), minTradingDays: z.number().int().min(1).max(365),
  timezone: z.string().max(60).refine((v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'Unknown time zone'),
  overallMode: z.enum(['static', 'trailing']), maxSampleGapMinutes: z.number().int().min(1).max(1440),
  retry: z.strictObject({
    enabled: z.boolean(), maxAttempts: z.number().int().min(2).max(100).nullable(), waitDays: z.number().int().min(0).max(365),
    newAccountRequired: z.boolean(), examRetakeRequired: z.boolean(),
  }),
});
export const orderSchema = z.strictObject({ kind: z.enum(['modules', 'lessons']), ids: z.array(id).min(1).max(200) });
export const reviewSchema = z.strictObject({ decision: z.enum(['dismissed', 'confirmed']), note: text(3, 500) });
export const revokeSchema = z.strictObject({ reason: text(3, 500) });
export const pageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(100_000).default(0) });
