import { randomUUID } from 'node:crypto';
import { withTransaction, type Db } from '../db/index.js';
import { AppError, conflict, forbidden, notFound } from '../errors.js';
import type { EventBus } from '../events.js';
import { grade, publicQuestion, snapshotQuestions, type Answer, type Question, type SnapshotQuestion } from './grading.js';

type Q = Pick<Db, 'query'>;
export interface Settings {
  passMark: number; maxAttempts: number | null; retryWaitMinutes: number; shuffleQuestions: boolean; shuffleOptions: boolean;
  review: 'score' | 'topics' | 'full'; durationMinutes: number | null; questionCount: number | null;
}
export interface CourseRow { id: string; title: string; description: string | null; level: string; status: string; sort_order: number }
export interface ModuleRow { id: string; course_id: string; title: string; position: number }
export interface LessonRow { id: string; module_id: string; title: string; content: string; youtube_id: string | null; position: number; required: boolean; requires_assessment: boolean; status: string }
export interface AssessmentRow { id: string; slot: string; course_id: string; lesson_id: string | null; settings: Settings; questions: Question[]; status: string }
export interface AttemptRow {
  id: string; assessment_id: string; user_id: string; number: number; status: 'open' | 'submitted'; started_at: Date; expires_at: Date | null; submitted_at: Date | null;
  settings: Settings; snapshot: SnapshotQuestion[]; answers: Record<string, Answer>; score_bp: number | null; passed: boolean | null; auto_submitted: boolean;
}
export interface Ctx { db: Db; now: () => Date; events: EventBus }

/** Seconds allowed for a submission already on its way when the clock runs out. */
const GRACE_MS = 30_000;

export const activeCourse = async (db: Q) =>
  (await db.query<CourseRow>("select * from courses where structured = true and status = 'published' order by sort_order, title limit 1")).rows[0];

export async function curriculum(db: Q, courseId: string, publishedOnly: boolean): Promise<{ modules: ModuleRow[]; lessons: LessonRow[] }> {
  const modules = (await db.query<ModuleRow>('select * from course_modules where course_id = $1 order by position, title', [courseId])).rows;
  const all = (await db.query<LessonRow>(
    'select l.* from course_lessons l join course_modules m on m.id = l.module_id where m.course_id = $1', [courseId])).rows;
  const order = new Map(modules.map((m, i) => [m.id, i]));
  const lessons = all.filter((l) => !publishedOnly || l.status === 'published')
    .sort((a, b) => order.get(a.module_id)! - order.get(b.module_id)! || a.position - b.position || a.title.localeCompare(b.title));
  return { modules, lessons };
}

export const assessmentBySlot = async (db: Q, slot: string) => (await db.query<AssessmentRow>('select * from assessments where slot = $1', [slot])).rows[0];
export const finalExam = async (db: Q, courseId: string) => {
  const a = await assessmentBySlot(db, `final:${courseId}`);
  return a?.status === 'published' && a.questions.length ? a : undefined;
};

const attemptsFor = async (db: Q, userId: string, assessmentId: string) =>
  (await db.query<AttemptRow>('select * from assessment_attempts where user_id = $1 and assessment_id = $2 order by number', [userId, assessmentId])).rows;

/** Grades an open attempt exactly once; the `status = 'open'` guard makes a second submission a no-op (returns undefined). */
async function close(ctx: Ctx, attempt: AttemptRow, answers: Record<string, Answer>, auto: boolean): Promise<AttemptRow | undefined> {
  const result = grade(attempt.snapshot, answers, attempt.settings.passMark);
  const done = await withTransaction(ctx.db, async (tx) => {
    const row = (await tx.query<AttemptRow>(
      `update assessment_attempts set status = 'submitted', submitted_at = $2, answers = $3, score_bp = $4, passed = $5, auto_submitted = $6
       where id = $1 and status = 'open' returning *`,
      [attempt.id, ctx.now(), JSON.stringify(answers), result.scoreBp, result.passed, auto])).rows[0];
    if (!row) return undefined;
    const a = (await tx.query<AssessmentRow>('select * from assessments where id = $1', [row.assessment_id])).rows[0]!;
    if (row.passed && a.lesson_id) await markLessonPassed(tx, row.user_id, a.lesson_id, ctx.now());
    return { row, a };
  });
  if (!done) return undefined;
  const { row, a } = done;
  const kind = a.lesson_id ? (row.passed ? 'lesson_passed' : 'assessment_failed') : (row.passed ? 'exam_passed' : 'assessment_failed');
  await ctx.events.emit('academy.notice', { userId: row.user_id, kind, key: `attempt:${row.id}` });
  if (row.passed && a.lesson_id) {
    const g = await gates(ctx.db, row.user_id);
    if (g.examUnlocked && !g.examPassed) await ctx.events.emit('academy.notice', { userId: row.user_id, kind: 'exam_unlocked', key: `course:${a.course_id}` });
  }
  if (row.passed && !a.lesson_id) await ctx.events.emit('academy.notice', { userId: row.user_id, kind: 'challenge_unlocked', key: `course:${a.course_id}` });
  return row;
}

async function markLessonPassed(db: Q, userId: string, lessonId: string, at: Date) {
  await db.query('insert into lesson_progress (user_id, lesson_id, started_at) values ($1,$2,$3) on conflict (user_id, lesson_id) do nothing', [userId, lessonId, at]);
  await db.query('update lesson_progress set passed_at = $3 where user_id = $1 and lesson_id = $2 and passed_at is null', [userId, lessonId, at]);
}
export async function openLesson(db: Q, userId: string, lessonId: string, at: Date) {
  await db.query('insert into lesson_progress (user_id, lesson_id, started_at) values ($1,$2,$3) on conflict (user_id, lesson_id) do nothing', [userId, lessonId, at]);
}
export { markLessonPassed };

/** Submits, with their saved answers, any of this person's timed attempts whose time has run out. */
export async function closeExpired(ctx: Ctx, userId?: string): Promise<void> {
  const { rows } = await ctx.db.query<AttemptRow>(
    `select * from assessment_attempts where status = 'open'${userId ? ' and user_id = $1' : ''}`, userId ? [userId] : []);
  for (const r of rows) if (r.expires_at && ctx.now().getTime() > r.expires_at.getTime() + GRACE_MS) await close(ctx, r, r.answers, true);
}

/** The backend's answer to "what may this person open?". Every route that unlocks something asks here. */
export async function gates(db: Q, userId: string) {
  const course = await activeCourse(db);
  const none = { course, enrolled: false, required: 0, requiredPassed: 0, lessonsComplete: false, examAvailable: false, examUnlocked: false, examPassed: false,
    challenge: undefined as { id: string; status: string; number: number; ended_at: Date | null; review_required: boolean } | undefined,
    challengeUnlocked: false, challengePassed: false, certificateUnlocked: false };
  if (!course) return none;
  const enrolled = (await db.query('select 1 from enrollments where user_id = $1 and course_id = $2', [userId, course.id])).rows.length > 0;
  const { lessons } = await curriculum(db, course.id, true);
  const passed = new Set((await db.query<{ lesson_id: string }>('select lesson_id from lesson_progress where user_id = $1 and passed_at is not null', [userId])).rows.map((r) => r.lesson_id));
  const required = lessons.filter((l) => l.required);
  const requiredPassed = required.filter((l) => passed.has(l.id)).length;
  const lessonsComplete = enrolled && required.length > 0 && requiredPassed === required.length;
  const exam = await finalExam(db, course.id);
  const challenge = (await db.query<NonNullable<typeof none.challenge>>(
    'select id, status, number, ended_at, review_required from demo_challenges where user_id = $1 and course_id = $2 order by number desc limit 1', [userId, course.id])).rows[0];
  const examAssessment = exam ?? await assessmentBySlot(db, `final:${course.id}`);
  const examPassed = examAssessment ? (await attemptsFor(db, userId, examAssessment.id)).some((a) => a.passed) : false;
  const challengePassed = challenge?.status === 'passed';
  return {
    course, enrolled, required: required.length, requiredPassed, lessonsComplete, examAvailable: !!exam,
    examUnlocked: lessonsComplete && !!exam, examPassed, challenge, challengeUnlocked: examPassed && lessonsComplete, challengePassed,
    certificateUnlocked: lessonsComplete && examPassed && challengePassed,
  };
}
export type Gates = Awaited<ReturnType<typeof gates>>;

/** The assessment a student may work on, or an explanation of why not. */
async function allowed(ctx: Ctx, userId: string, a: AssessmentRow) {
  const g = await gates(ctx.db, userId);
  if (!g.course || a.course_id !== g.course.id || a.status !== 'published' || !a.questions.length) throw notFound('Assessment not found');
  if (!g.enrolled) throw forbidden('Enrol in the course first.');
  if (a.lesson_id) {
    const { lessons } = await curriculum(ctx.db, g.course.id, true);
    if (!lessons.some((l) => l.id === a.lesson_id)) throw notFound('Assessment not found');
  } else if (!g.examUnlocked) throw new AppError(403, 'LOCKED', 'Complete and pass all required lessons to unlock.');
  return g;
}

export async function attemptState(ctx: Ctx, userId: string, a: AssessmentRow) {
  const rows = await attemptsFor(ctx.db, userId, a.id);
  let counted = rows;
  // After a failed challenge the administrator may require the exam again: attempts before the failure no longer count.
  if (!a.lesson_id) {
    const failed = (await ctx.db.query<{ ended_at: Date; rules: { retry: { examRetakeRequired: boolean } } }>(
      "select ended_at, rules from demo_challenges where user_id = $1 and course_id = $2 and status = 'failed' order by number desc limit 1", [userId, a.course_id])).rows[0];
    if (failed?.rules.retry.examRetakeRequired) counted = rows.filter((r) => r.started_at > failed.ended_at);
  }
  const s = a.settings;
  const open = rows.find((r) => r.status === 'open');
  const passed = counted.some((r) => r.passed);
  const used = counted.filter((r) => r.status === 'submitted');
  const last = used.at(-1);
  const retryAt = last && s.retryWaitMinutes ? new Date(last.submitted_at!.getTime() + s.retryWaitMinutes * 60_000) : null;
  const attemptsLeft = s.maxAttempts === null ? null : Math.max(0, s.maxAttempts - used.length);
  const blocked = open ? null : passed ? 'You have already passed.' : attemptsLeft === 0 ? 'No attempts remain.'
    : retryAt && retryAt > ctx.now() ? 'Please wait before trying again.' : null;
  return { rows, open, passed, attemptsLeft, retryAt: blocked && retryAt && retryAt > ctx.now() ? retryAt : null, blocked };
}

export const attemptView = (r: AttemptRow, now: Date) => ({
  id: r.id, number: r.number, status: r.status, startedAt: r.started_at, expiresAt: r.expires_at, serverNow: now,
  submittedAt: r.submitted_at, autoSubmitted: r.auto_submitted, passMark: r.settings.passMark,
  score: r.score_bp === null ? null : r.score_bp / 100, passed: r.passed,
  ...(r.status === 'open' ? { questions: r.snapshot.map(publicQuestion), answers: r.answers } : {}),
});

/** What may be shown after submission, decided by the policy frozen into the attempt. */
export function feedback(r: AttemptRow) {
  if (r.status !== 'submitted') return null;
  const graded = grade(r.snapshot, r.answers, r.settings.passMark);
  if (r.settings.review === 'score') return { revisit: [], questions: [] };
  const revisit = [...new Set(r.snapshot.filter((q) => !graded.results.find((x) => x.id === q.id)!.correct && q.topic).map((q) => q.topic))];
  return {
    revisit,
    questions: r.snapshot.map((q) => ({
      ...graded.results.find((x) => x.id === q.id)!, prompt: q.prompt, topic: q.topic,
      ...(r.settings.review === 'full' ? {
        explanation: q.explanation,
        correctAnswer: q.type === 'short' ? q.accepted.join(' / ') : q.type === 'matching' ? q.options.map((o) => `${o.text}: ${o.match}`).join('; ')
          : q.options.filter((o) => o.correct).map((o) => o.text).join('; '),
      } : {}),
    })),
  };
}

export async function startAttempt(ctx: Ctx, userId: string, a: AssessmentRow): Promise<AttemptRow> {
  await closeExpired(ctx, userId);
  await allowed(ctx, userId, a);
  const st = await attemptState(ctx, userId, a);
  if (st.open) return st.open; // resume: an interruption never costs an attempt, and the clock keeps running
  if (st.blocked) throw conflict(st.blocked);
  const s = a.settings; const now = ctx.now();
  if (a.lesson_id) await openLesson(ctx.db, userId, a.lesson_id, now);
  const { rows } = await ctx.db.query<AttemptRow>(
    `insert into assessment_attempts (id, assessment_id, user_id, number, status, started_at, expires_at, settings, snapshot)
     values ($1,$2,$3,$4,'open',$5,$6,$7,$8) returning *`,
    [randomUUID(), a.id, userId, (st.rows.at(-1)?.number ?? 0) + 1, now,
      s.durationMinutes ? new Date(now.getTime() + s.durationMinutes * 60_000) : null, JSON.stringify(s), JSON.stringify(snapshotQuestions(a.questions, s))]);
  return rows[0]!;
}

export async function ownAttempt(db: Q, userId: string, id: string): Promise<AttemptRow> {
  const r = (await db.query<AttemptRow>('select * from assessment_attempts where id = $1 and user_id = $2', [id, userId])).rows[0];
  if (!r) throw notFound('Attempt not found');
  return r;
}

export async function saveAnswers(ctx: Ctx, userId: string, id: string, answers: Record<string, Answer>) {
  await closeExpired(ctx, userId);
  const r = await ownAttempt(ctx.db, userId, id);
  if (r.status !== 'open' || (r.expires_at && ctx.now() > r.expires_at)) throw conflict('This attempt is closed, so answers can no longer change.');
  await ctx.db.query("update assessment_attempts set answers = $2 where id = $1 and status = 'open'", [id, JSON.stringify(answers)]);
}

export async function submitAttempt(ctx: Ctx, userId: string, id: string, answers: Record<string, Answer>): Promise<AttemptRow> {
  await closeExpired(ctx, userId);
  const r = await ownAttempt(ctx.db, userId, id);
  const done = r.status === 'open' ? await close(ctx, r, answers, false) : undefined;
  if (!done) throw conflict('This attempt has already been submitted.');
  return done;
}
