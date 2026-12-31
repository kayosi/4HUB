import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { audit } from '../billing/repo.js';
import * as course from '../academy/course.js';
import * as ch from '../academy/challenge.js';
import { issueIfEligible } from '../academy/certificate.js';
import { buildQuestion, publicQuestion } from '../academy/grading.js';
import { assessmentSchema, courseSchema, id, lessonSchema, moduleSchema, orderSchema, pageSchema, reviewSchema, revokeSchema, rulesSchema } from '../academy/schemas.js';
import { withTransaction, type Db } from '../db/index.js';
import { conflict, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { requireRole } from '../plugins/auth.js';
import { embedUrl, youtubeIdFrom } from '../resources/youtube.js';

type Q = Pick<Db, 'query'>;

const adminAcademyRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const ctx: course.Ctx = { db, now: app.now, events: app.events };
  app.addHook('preHandler', requireRole('admin'));
  const param = (req: FastifyRequest) => { const r = id.safeParse((req.params as { id: string }).id); if (!r.success) throw notFound(); return r.data; };
  /** Every write and its audit row commit together. */
  const write = <T>(req: FastifyRequest, action: string, entityType: string, entityId: string, data: object, fn: (tx: Q) => Promise<T>) =>
    withTransaction(db, async (tx) => { const out = await fn(tx); await audit(tx, { actorId: req.user!.id, action, entityType, entityId, data }); return out; });
  const must = async (q: Q, sql: string, params: unknown[], what: string) => { const r = (await q.query(sql, params)).rows[0]; if (!r) throw notFound(`${what} not found`); return r; };

  app.get('/overview', async () => {
    const n = async (sql: string) => Number((await db.query<{ n: string }>(sql)).rows[0]?.n ?? 0);
    return {
      enrolled: await n('select count(*) as n from enrollments'),
      progressing: (await db.query('select distinct user_id from lesson_progress where passed_at is not null')).rows.length,
      examPassed: (await db.query('select distinct t.user_id from assessment_attempts t join assessments a on a.id = t.assessment_id where a.lesson_id is null and t.passed = true')).rows.length,
      inChallenge: await n("select count(*) as n from demo_challenges where status = 'in_progress'"),
      challengePassed: await n("select count(*) as n from demo_challenges where status = 'passed'"),
      challengeFailed: await n("select count(*) as n from demo_challenges where status = 'failed'"),
      needsReview: await n("select count(*) as n from challenge_violations where status = 'review'"),
      certificates: await n('select count(*) as n from certificates where revoked_at is null'),
    };
  });

  // -------------------------------------------------------------------------------------------------------- content
  app.get('/courses', async () => ({ courses: (await db.query('select id, title, description, level, status, sort_order as "sortOrder" from courses where structured = true order by sort_order, title')).rows }));
  app.post('/courses', async (req, reply) => {
    const b = parse(courseSchema, req.body); const cid = randomUUID();
    await write(req, 'academy.course_created', 'course', cid, { title: b.title }, (tx) => tx.query(
      'insert into courses (id, title, description, level, status, sort_order, structured) values ($1,$2,$3,$4,$5,$6,true)', [cid, b.title, b.description, b.level, b.status, b.sortOrder]));
    return reply.code(201).send({ id: cid });
  });
  app.patch('/courses/:id', async (req) => {
    const b = parse(courseSchema, req.body); const cid = param(req);
    await write(req, 'academy.course_updated', 'course', cid, { status: b.status }, (tx) => must(tx,
      'update courses set title=$2, description=$3, level=$4, status=$5, sort_order=$6, updated_at=now() where id=$1 and structured = true returning id',
      [cid, b.title, b.description, b.level, b.status, b.sortOrder], 'Course'));
    return { id: cid };
  });
  app.get('/courses/:id', async (req) => {
    const cid = param(req);
    await must(db, 'select id from courses where id = $1 and structured = true', [cid], 'Course');
    const { modules, lessons } = await course.curriculum(db, cid, false);
    const assessments = (await db.query<course.AssessmentRow>('select * from assessments where course_id = $1', [cid])).rows;
    return {
      modules: modules.map((m) => ({ id: m.id, title: m.title, position: m.position })),
      lessons: lessons.map((l) => ({ id: l.id, moduleId: l.module_id, title: l.title, content: l.content, video: l.youtube_id ? `https://youtu.be/${l.youtube_id}` : null, position: l.position, required: l.required, requiresAssessment: l.requires_assessment, status: l.status })),
      assessments: assessments.map((a) => ({ id: a.id, lessonId: a.lesson_id, status: a.status, settings: a.settings, questions: a.questions.map((q) => ({ ...q, options: q.options.map((o) => ({ text: o.text, correct: o.correct, match: o.match })) })) })),
    };
  });
  app.post('/modules', async (req, reply) => {
    const b = parse(moduleSchema, req.body); const mid = randomUUID();
    await write(req, 'academy.module_created', 'course', b.courseId, { title: b.title }, async (tx) => {
      await must(tx, 'select id from courses where id = $1 and structured = true', [b.courseId], 'Course');
      await tx.query('insert into course_modules (id, course_id, title, position) values ($1,$2,$3,$4)', [mid, b.courseId, b.title, b.position]);
    });
    return reply.code(201).send({ id: mid });
  });
  app.patch('/modules/:id', async (req) => {
    const b = parse(moduleSchema, req.body); const mid = param(req);
    await write(req, 'academy.module_updated', 'course', b.courseId, { title: b.title }, (tx) => must(tx,
      'update course_modules set title=$3, position=$4 where id=$1 and course_id=$2 returning id', [mid, b.courseId, b.title, b.position], 'Module'));
    return { id: mid };
  });
  const lessonValues = (b: ReturnType<typeof lessonSchema.parse>) =>
    [b.moduleId, b.title, b.content, b.video ? youtubeIdFrom(b.video) : null, b.position, b.required, b.requiresAssessment, b.status];
  app.post('/lessons', async (req, reply) => {
    const b = parse(lessonSchema, req.body); const lid = randomUUID();
    await write(req, 'academy.lesson_created', 'lesson', lid, { title: b.title, status: b.status }, async (tx) => {
      await must(tx, 'select id from course_modules where id = $1', [b.moduleId], 'Module');
      await tx.query('insert into course_lessons (id, module_id, title, content, youtube_id, position, required, requires_assessment, status) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [lid, ...lessonValues(b)]);
    });
    return reply.code(201).send({ id: lid });
  });
  app.patch('/lessons/:id', async (req) => {
    const b = parse(lessonSchema, req.body); const lid = param(req);
    await write(req, 'academy.lesson_updated', 'lesson', lid, { status: b.status }, async (tx) => {
      await must(tx, 'select id from course_modules where id = $1', [b.moduleId], 'Module');
      await must(tx, 'update course_lessons set module_id=$2, title=$3, content=$4, youtube_id=$5, position=$6, required=$7, requires_assessment=$8, status=$9, updated_at=now() where id=$1 returning id', [lid, ...lessonValues(b)], 'Lesson');
    });
    return { id: lid };
  });
  /** Exactly what a student would receive, including drafts, without answer keys and without touching anyone's progress. */
  app.get('/lessons/:id/preview', async (req) => {
    const l = await must(db, 'select * from course_lessons where id = $1', [param(req)], 'Lesson') as course.LessonRow;
    const a = await course.assessmentBySlot(db, `lesson:${l.id}`);
    return { lesson: { title: l.title, content: l.content, embedUrl: l.youtube_id ? embedUrl(l.youtube_id) : null }, questions: (a?.questions ?? []).map(publicQuestion) };
  });
  app.put('/order', async (req) => {
    const b = parse(orderSchema, req.body);
    await write(req, `academy.${b.kind}_reordered`, 'course', b.ids[0]!, {}, async (tx) => {
      const table = b.kind === 'modules' ? 'course_modules' : 'course_lessons';
      for (const [i, item] of b.ids.entries()) await tx.query(`update ${table} set position = $2 where id = $1`, [item, i]);
    });
    return { ok: true };
  });
  app.put('/assessments', { bodyLimit: 1_000_000 }, async (req) => {
    const b = parse(assessmentSchema, req.body);
    const slot = b.lessonId ? `lesson:${b.lessonId}` : `final:${b.courseId}`;
    const courseId = b.courseId ?? (await must(db, 'select m.course_id from course_lessons l join course_modules m on m.id = l.module_id where l.id = $1', [b.lessonId], 'Lesson') as { course_id: string }).course_id;
    await must(db, 'select id from courses where id = $1 and structured = true', [courseId], 'Course');
    const aid = (await course.assessmentBySlot(db, slot))?.id ?? randomUUID();
    await write(req, 'academy.assessment_saved', 'assessment', aid, { passMark: b.settings.passMark, status: b.status, questions: b.questions.length }, (tx) => tx.query(
      `insert into assessments (id, slot, course_id, lesson_id, settings, questions, status) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (slot) do update set settings = excluded.settings, questions = excluded.questions, status = excluded.status, updated_at = now()`,
      [aid, slot, courseId, b.lessonId, JSON.stringify(b.settings), JSON.stringify(b.questions.map(buildQuestion)), b.status]));
    return { id: aid };
  });

  // ------------------------------------------------------------------------------------- challenge rules, students
  app.get('/rules', async () => ({ rules: await ch.getRules(db) }));
  app.put('/rules', async (req) => {
    const rules = parse(rulesSchema, req.body);
    await write(req, 'academy.rules_updated', 'challenge_settings', '00000000-0000-0000-0000-000000000001', { rules }, (tx) => tx.query(
      'insert into challenge_settings (id, rules) values (1, $1) on conflict (id) do update set rules = excluded.rules, updated_at = now()', [JSON.stringify(rules)]));
    return { rules };
  });
  app.get('/students', async (req) => {
    const q = parse(pageSchema, req.query);
    const rows = (await db.query<{ user_id: string; display_name: string; email: string }>(
      'select e.user_id, u.display_name, u.email from enrollments e join users u on u.id = e.user_id order by e.enrolled_at desc limit $1 offset $2', [q.limit, q.offset])).rows;
    const students = [];
    for (const r of rows) {
      const g = await course.gates(db, r.user_id);
      students.push({ id: r.user_id, name: r.display_name, email: r.email, passed: g.requiredPassed, required: g.required, examPassed: g.examPassed, challenge: g.challenge?.status ?? 'not_started' });
    }
    return { students };
  });
  app.get('/students/:id', async (req) => {
    const uid = param(req);
    await must(db, 'select id from users where id = $1', [uid], 'Student');
    const attempts = (await db.query(
      `select coalesce(l.title, 'Final Exam') as assessment, t.number, t.status, t.score_bp as "scoreBp", t.passed, t.submitted_at as "submittedAt"
       from assessment_attempts t join assessments a on a.id = t.assessment_id left join course_lessons l on l.id = a.lesson_id where t.user_id = $1 order by t.started_at desc`, [uid])).rows;
    const challenges = [];
    for (const c of (await db.query<ch.ChallengeRow>('select * from demo_challenges where user_id = $1 order by number desc', [uid])).rows) {
      challenges.push({ ...ch.challengeView(c), violations: (await ch.violationsFor(db, c.id)).map(ch.violationView) });
    }
    const certificates = (await db.query('select id, number, awarded_at as "awardedAt", revoked_at as "revokedAt" from certificates where user_id = $1', [uid])).rows;
    return { attempts, challenges, certificates };
  });
  app.post('/violations/:id/review', async (req) => {
    const b = parse(reviewSchema, req.body);
    const vid = param(req);
    await ch.review(ctx, req.user!.id, vid, b.decision, b.note);
    const owner = (await db.query<{ user_id: string }>('select c.user_id from challenge_violations v join demo_challenges c on c.id = v.challenge_id where v.id = $1', [vid])).rows[0];
    if (owner) await issueIfEligible(ctx, owner.user_id);
    return { ok: true };
  });
  app.post('/certificates/:id/revoke', async (req) => {
    const b = parse(revokeSchema, req.body); const cid = param(req);
    await write(req, 'certificate.revoked', 'certificate', cid, { reason: b.reason }, async (tx) => {
      const done = await tx.query('update certificates set revoked_at=$2, revoked_by=$3, revoke_reason=$4 where id=$1 and revoked_at is null returning id', [cid, app.now(), req.user!.id, b.reason]);
      if (!done.rows.length) throw conflict('That certificate does not exist or is already revoked.');
    });
    return { ok: true };
  });
};
export default adminAcademyRoutes;
