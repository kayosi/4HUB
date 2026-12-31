import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import * as course from '../academy/course.js';
import * as ch from '../academy/challenge.js';
import { methodology } from '../academy/challengeRules.js';
import { certificateFor, certificatePdf, certificateView, issueIfEligible } from '../academy/certificate.js';
import { answersSchema, connectSchema, id } from '../academy/schemas.js';
import { AppError, conflict, forbidden, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { requireAuth } from '../plugins/auth.js';
import { embedUrl } from '../resources/youtube.js';

const toId = (v: unknown, what: string) => { const r = id.safeParse(v); if (!r.success) throw notFound(`${what} not found`); return r.data; };
const param = (req: FastifyRequest, what: string) => toId((req.params as { id: string }).id, what);

export const academyRoutes: FastifyPluginAsync = async (app) => {
  const ctx: course.Ctx = { db: app.db, now: app.now, events: app.events };
  const uid = (req: FastifyRequest) => req.user!.id;
  const limited = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
  app.addHook('preHandler', requireAuth);
  app.addHook('onSend', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store'); });

  /** Menu states, in menu order. */
  app.get('/status', async (req) => {
    const g = await course.gates(ctx.db, uid(req));
    const cert = await certificateFor(ctx.db, uid(req));
    const item = (state: string, reason: string | null = null) => ({ state, reason });
    return {
      course: item(g.lessonsComplete ? 'completed' : g.enrolled ? 'in_progress' : 'available'),
      exam: g.examPassed ? item('passed') : g.examUnlocked ? item('available') : item('locked', 'Complete and pass all required lessons to unlock.'),
      challenge: g.challengePassed ? item('passed') : g.challenge?.status === 'failed' ? item('failed') : g.challenge ? item('in_progress')
        : g.challengeUnlocked ? item('available') : item('locked', 'Pass your final examination to unlock.'),
      certificate: cert || g.certificateUnlocked ? item('available') : item('locked', 'Pass the Demo Challenge to receive your certificate.'),
    };
  });

  app.get('/course', async (req) => {
    await course.closeExpired(ctx, uid(req));
    const g = await course.gates(ctx.db, uid(req));
    if (!g.course) return { course: null };
    const { modules, lessons } = await course.curriculum(ctx.db, g.course.id, true);
    const progress = new Map((await ctx.db.query<{ lesson_id: string; started_at: Date; passed_at: Date | null }>(
      'select lesson_id, started_at, passed_at from lesson_progress where user_id = $1', [uid(req)])).rows.map((r) => [r.lesson_id, r]));
    const attempts = (await ctx.db.query<{ lesson_id: string; status: string; score_bp: number | null; passed: boolean | null; submitted_at: Date | null; number: number }>(
      `select a.lesson_id, t.status, t.score_bp, t.passed, t.submitted_at, t.number from assessment_attempts t join assessments a on a.id = t.assessment_id
       where t.user_id = $1 and a.course_id = $2 order by t.started_at`, [uid(req), g.course.id])).rows;
    const state = (lessonId: string) => {
      const p = progress.get(lessonId); const mine = attempts.filter((a) => a.lesson_id === lessonId);
      if (p?.passed_at) return 'passed';
      if (mine.some((a) => a.status === 'open')) return 'assessment_pending';
      if (mine.length) return 'failed';
      return p ? 'in_progress' : 'not_started';
    };
    const list = lessons.map((l) => ({ id: l.id, moduleId: l.module_id, title: l.title, required: l.required, state: state(l.id) }));
    const times = [...attempts.map((a) => a.submitted_at), ...[...progress.values()].map((p) => p.passed_at ?? p.started_at)].filter((t): t is Date => !!t);
    return {
      course: { id: g.course.id, title: g.course.title, description: g.course.description }, enrolled: g.enrolled,
      modules: modules.map((m) => ({ id: m.id, title: m.title, lessons: list.filter((l) => l.moduleId === m.id) })).filter((m) => m.lessons.length),
      progress: {
        percent: g.required ? Math.floor((g.requiredPassed * 100) / g.required) : 0, required: g.required, passed: g.requiredPassed, remaining: g.required - g.requiredPassed,
        completedModules: modules.filter((m) => { const r = list.filter((l) => l.moduleId === m.id && l.required); return r.length && r.every((l) => l.state === 'passed'); }).length,
        nextLessonId: list.find((l) => l.required && l.state !== 'passed')?.id ?? null,
        latestActivity: times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null,
      },
      results: attempts.filter((a) => a.status === 'submitted').slice(-10).reverse().map((a) => ({
        lesson: lessons.find((l) => l.id === a.lesson_id)?.title ?? 'Final Exam', score: a.score_bp! / 100, passed: a.passed, number: a.number, at: a.submitted_at,
      })),
    };
  });

  app.post('/enroll', async (req) => {
    const c = await course.activeCourse(ctx.db);
    if (!c) throw notFound('No course is available yet.');
    await ctx.db.query('insert into enrollments (user_id, course_id, enrolled_at) values ($1,$2,$3) on conflict (user_id, course_id) do nothing', [uid(req), c.id, ctx.now()]);
    return { enrolled: true };
  });

  const enrolledLesson = async (req: FastifyRequest) => {
    const lessonId = param(req, 'Lesson');
    const g = await course.gates(ctx.db, uid(req));
    const lesson = g.course ? (await course.curriculum(ctx.db, g.course.id, true)).lessons.find((l) => l.id === lessonId) : undefined;
    if (!lesson) throw notFound('Lesson not found');
    if (!g.enrolled) throw forbidden('Enrol in the course first.');
    return lesson;
  };
  const summary = async (userId: string, a: course.AssessmentRow | undefined) => {
    if (!a || a.status !== 'published' || !a.questions.length) return null;
    const st = await course.attemptState(ctx, userId, a);
    return {
      id: a.id, passMark: a.settings.passMark, durationMinutes: a.settings.durationMinutes,
      questionCount: Math.min(a.settings.questionCount ?? a.questions.length, a.questions.length), maxAttempts: a.settings.maxAttempts,
      attemptsLeft: st.attemptsLeft, blocked: st.blocked, retryAt: st.retryAt, openAttemptId: st.open?.id ?? null, passed: st.passed,
      attempts: st.rows.map((r) => ({ id: r.id, number: r.number, status: r.status, score: r.score_bp === null ? null : r.score_bp / 100, passed: r.passed, at: r.submitted_at })),
    };
  };

  app.get('/lessons/:id', async (req) => {
    const lesson = await enrolledLesson(req);
    await course.openLesson(ctx.db, uid(req), lesson.id, ctx.now());
    await course.closeExpired(ctx, uid(req));
    const passed = (await ctx.db.query('select 1 from lesson_progress where user_id = $1 and lesson_id = $2 and passed_at is not null', [uid(req), lesson.id])).rows.length > 0;
    return {
      lesson: {
        id: lesson.id, title: lesson.title, content: lesson.content, embedUrl: lesson.youtube_id ? embedUrl(lesson.youtube_id) : null,
        requiresAssessment: lesson.requires_assessment, passed,
      },
      assessment: lesson.requires_assessment ? await summary(uid(req), await course.assessmentBySlot(ctx.db, `lesson:${lesson.id}`)) : null,
    };
  });

  app.post('/lessons/:id/complete', async (req) => {
    const lesson = await enrolledLesson(req);
    if (lesson.requires_assessment) throw conflict('This lesson is completed by passing its quiz.');
    await course.markLessonPassed(ctx.db, uid(req), lesson.id, ctx.now());
    return { passed: true };
  });

  app.get('/exam', async (req) => {
    await course.closeExpired(ctx, uid(req));
    const g = await course.gates(ctx.db, uid(req));
    const exam = g.course ? await course.finalExam(ctx.db, g.course.id) : undefined;
    return { unlocked: g.examUnlocked, available: g.examAvailable, passed: g.examPassed, assessment: g.examUnlocked || g.examPassed ? await summary(uid(req), exam) : null };
  });

  app.post('/assessments/:id/attempts', limited(20), async (req, reply) => {
    const a = (await ctx.db.query<course.AssessmentRow>('select * from assessments where id = $1', [param(req, 'Assessment')])).rows[0];
    if (!a) throw notFound('Assessment not found');
    const r = await course.startAttempt(ctx, uid(req), a);
    return reply.code(201).send({ attempt: course.attemptView(r, ctx.now()) });
  });
  app.get('/attempts/:id', async (req) => {
    await course.closeExpired(ctx, uid(req));
    const r = await course.ownAttempt(ctx.db, uid(req), param(req, 'Attempt'));
    return { attempt: course.attemptView(r, ctx.now()), feedback: course.feedback(r) };
  });
  app.put('/attempts/:id/answers', limited(120), async (req) => {
    await course.saveAnswers(ctx, uid(req), param(req, 'Attempt'), parse(answersSchema, req.body).answers);
    return { saved: true };
  });
  app.post('/attempts/:id/submit', limited(20), async (req) => {
    const r = await course.submitAttempt(ctx, uid(req), param(req, 'Attempt'), parse(answersSchema, req.body).answers);
    return { attempt: course.attemptView(r, ctx.now()), feedback: course.feedback(r) };
  });

  // ------------------------------------------------------------------------------------------------ demo challenge
  app.get('/challenge', async (req) => {
    const g = await course.gates(ctx.db, uid(req));
    const c = await ch.latestChallenge(ctx.db, uid(req));
    if (!g.challengeUnlocked && !c) return { unlocked: false, challenge: null };
    const rules = c?.status === 'in_progress' ? c.rules : await ch.getRules(ctx.db);
    const all = (await ctx.db.query<ch.ChallengeRow>('select * from demo_challenges where user_id = $1 order by number desc', [uid(req)])).rows;
    return {
      unlocked: true, connectionAvailable: !!(app.mt5.gateway && app.mt5.key), rules, methodology: methodology(rules),
      startBlock: await ch.startBlock(ctx, uid(req)), challenge: c ? ch.challengeView(c) : null,
      violations: c ? (await ch.violationsFor(ctx.db, c.id)).map(ch.violationView) : [],
      history: all.slice(1).map((h) => ({ id: h.id, number: h.number, status: h.status, startedAt: h.started_at, endedAt: h.ended_at })),
    };
  });
  app.post('/challenge/connect', limited(10), async (req, reply) => {
    const { login, server, investorPassword } = parse(connectSchema, req.body);
    const c = await ch.connect(ctx, app.mt5, uid(req), { login, server, investorPassword });
    // A first synchronisation straight away; if it fails the challenge is still active and the failure is shown.
    await ch.sync(ctx, app.mt5, c.id).catch(() => undefined);
    return reply.code(201).send({ challenge: ch.challengeView((await ch.latestChallenge(ctx.db, uid(req)))!) });
  });
  app.post('/challenge/sync', limited(4), async (req) => {
    const c = await ch.latestChallenge(ctx.db, uid(req));
    if (!c || c.status !== 'in_progress' || !c.credential_cipher) throw new AppError(409, 'CONFLICT', 'There is no connected challenge to synchronise.');
    await ch.sync(ctx, app.mt5, c.id);
    await issueIfEligible(ctx, uid(req));
    return { challenge: ch.challengeView((await ch.latestChallenge(ctx.db, uid(req)))!) };
  });
  app.delete('/challenge/credential', async (req, reply) => { await ch.disconnect(ctx, uid(req)); return reply.code(204).send(); });

  /** The challenge's view of the existing trading journal: imported facts, the student's own notes and rule flags. */
  app.get('/challenge/journal', async (req) => {
    const c = await ch.latestChallenge(ctx.db, uid(req));
    if (!c?.account_id) return { trades: [], summary: null };
    const trades = (await ctx.db.query<{ id: string; provider_trade_id: string; symbol: string; direction: string; volume: number; opened_at: Date; closed_at: Date | null; entry_price: number; exit_price: number | null; stop_loss: number | null; take_profit: number | null; profit_minor: number | null; commission_minor: number; swap_minor: number; fee_minor: number; currency: string }>(
      'select * from journal_trades where user_id = $1 and account_id = $2 and opened_at >= $3 order by opened_at desc', [uid(req), c.account_id, c.started_at])).rows;
    const notes = (await ctx.db.query<{ id: string; trade_id: string; strategy: string; reason: string; market_conditions: string; emotion_before: string | null; followed_plan: boolean | null; lessons: string; notes: string }>(
      "select id, trade_id, strategy, reason, market_conditions, emotion_before, followed_plan, lessons, notes from journal_entries where user_id = $1 and kind = 'trade' order by created_at", [uid(req)])).rows;
    const violations = await ch.violationsFor(ctx.db, c.id);
    const rows = trades.map((t) => {
      const n = notes.find((x) => x.trade_id === t.id);
      return {
        id: t.id, positionId: t.provider_trade_id, symbol: t.symbol, direction: t.direction, volume: t.volume, openedAt: t.opened_at, closedAt: t.closed_at,
        entryPrice: t.entry_price, exitPrice: t.exit_price, stopLoss: t.stop_loss, takeProfit: t.take_profit, profitMinor: t.profit_minor,
        commissionMinor: t.commission_minor, swapMinor: t.swap_minor,
        netMinor: t.profit_minor === null ? null : t.profit_minor + t.commission_minor + t.swap_minor + t.fee_minor, currency: t.currency,
        note: n ? { id: n.id, strategy: n.strategy, reason: n.reason, marketConditions: n.market_conditions, emotionBefore: n.emotion_before, followedPlan: n.followed_plan, lessons: n.lessons, notes: n.notes } : null,
        flags: violations.filter((v) => v.ref === t.provider_trade_id && v.status !== 'dismissed').map((v) => v.rule),
      };
    });
    const closed = rows.filter((r) => r.netMinor !== null);
    const strategies: Record<string, number> = {};
    for (const r of rows) if (r.note?.strategy) strategies[r.note.strategy] = (strategies[r.note.strategy] ?? 0) + 1;
    return {
      trades: rows,
      summary: {
        count: rows.length, winners: closed.filter((r) => r.netMinor! > 0).length, losers: closed.filter((r) => r.netMinor! < 0).length,
        netMinor: closed.reduce((s, r) => s + r.netMinor!, 0), currency: c.rules.currency,
        journalled: rows.filter((r) => r.note).length, violations: violations.filter((v) => v.status === 'confirmed').length, strategies,
      },
    };
  });

  // --------------------------------------------------------------------------------------------------- certificate
  const verifyUrl = (code: string) => `${app.config.WEB_PUBLIC_URL.replace(/\/$/, '')}/verify/${code}`;
  app.get('/certificate', async (req) => {
    const cert = await issueIfEligible(ctx, uid(req));
    return { certificate: cert ? { ...certificateView(cert), verifyUrl: verifyUrl(cert.code) } : null };
  });
  app.get('/certificate/pdf', async (req, reply) => {
    const cert = await issueIfEligible(ctx, uid(req));
    if (!cert) throw new AppError(403, 'LOCKED', 'Pass the Demo Challenge to receive your certificate.');
    if (cert.revoked_at) throw new AppError(403, 'REVOKED', 'This certificate has been revoked.');
    return reply.type('application/pdf').header('Content-Disposition', `attachment; filename="${cert.number}.pdf"`).send(certificatePdf(cert, verifyUrl(cert.code)));
  });
};

/** Public verification: only the approved fields, and the same "not found" for anything unknown. */
export const certificateRoutes: FastifyPluginAsync = async (app) => {
  app.get('/verify/:code', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const code = (req.params as { code: string }).code;
    const row = /^[0-9a-f]{32}$/.test(code)
      ? (await app.db.query('select * from certificates where code = $1', [code])).rows[0] : undefined;
    if (!row) throw notFound('No certificate matches this verification code.');
    return { certificate: certificateView(row) };
  });
};
