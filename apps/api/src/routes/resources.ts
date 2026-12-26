import type { FastifyPluginAsync } from 'fastify';
import { audit } from '../billing/repo.js';
import { requireRole } from '../plugins/auth.js';
import { notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { createCourse, deleteCourse, getCourse, listCourses, updateCourse, type CourseRow, createResource, createTrainingRequest, deleteResource, getResource, hasOpenTrainingRequest, listResources, listTrainingRequests, updateResource, updateTrainingStatus, type ResourceRow, type TrainingRow } from '../resources/repo.js';
import { createCourseSchema, updateCourseSchema, adminResourceListSchema, adminTrainingListSchema, createResourceSchema, idSchema, trainingRequestSchema, updateResourceSchema, updateTrainingSchema } from '../resources/schemas.js';
import { embedUrl, thumbnailUrl, watchUrl, youtubeIdFrom } from '../resources/youtube.js';

/** What a visitor may see. Addresses are always built from the stored video id, never taken from input. */
const publicView = (r: ResourceRow) => ({
  id: r.id, title: r.title, description: r.description, youtubeId: r.youtube_id,
  watchUrl: watchUrl(r.youtube_id), embedUrl: embedUrl(r.youtube_id), thumbnailUrl: thumbnailUrl(r.youtube_id), createdAt: r.created_at, courseId: r.course_id,
});
const adminView = (r: ResourceRow) => ({ ...publicView(r), status: r.status, sortOrder: r.sort_order, updatedAt: r.updated_at });
const courseView = (c: CourseRow) => ({ id: c.id, title: c.title, description: c.description, level: c.level });
const adminCourseView = (c: CourseRow) => ({ ...courseView(c), status: c.status, sortOrder: c.sort_order });
const trainingView = (t: TrainingRow) => ({
  id: t.id, name: t.name, email: t.email, phone: t.phone, level: t.level, interest: t.interest, message: t.message,
  status: t.status, isMember: t.user_id !== null, createdAt: t.created_at, updatedAt: t.updated_at,
});

/** Public: the published videos. No sign-in. */
export const resourceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=30'); // identical for everyone
    const videos = await listResources(app.db, { status: 'published' });
    // Only published courses that have something to watch; a video in a hidden course is listed with the other videos.
    const courses = (await listCourses(app.db, true)).filter((c) => videos.some((v) => v.course_id === c.id));
    const shown = new Set(courses.map((c) => c.id));
    return { courses: courses.map(courseView), resources: videos.map((v) => publicView(v.course_id && !shown.has(v.course_id) ? { ...v, course_id: null } : v)) };
  });
};

/** Public: "I want to be trained". Anyone may ask; a signed-in member is linked to the request automatically. */
export const trainingRequestRoutes: FastifyPluginAsync = async (app) => {
  const limit = { rateLimit: { max: app.config.TRAINING_REQUESTS_PER_HOUR, timeWindow: '1 hour' } };
  app.post('/', { config: limit }, async (req, reply) => {
    const body = parse(trainingRequestSchema, req.body);
    // A person never sees the honeypot field; a script fills every field. Answer as if it worked, store nothing.
    if (body.website) return reply.code(201).send({ received: true });
    // The same address asking again while its first request is still open is answered the same way but not stored twice.
    const open = await hasOpenTrainingRequest(app.db, body.email, new Date(app.now().getTime() - 86_400_000));
    if (!open) await createTrainingRequest(app.db, { userId: req.user?.id ?? null, name: body.name, email: body.email, phone: body.phone, level: body.level, interest: body.interest, message: body.message });
    return reply.code(201).send({ received: true });
  });
};

/** Administrators: manage the videos and read the training requests (which hold personal details). */
export const adminResourceRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));
  const toId = (v: unknown, what: string): string => { const r = idSchema.safeParse(v); if (!r.success) throw notFound(`${what} not found`); return r.data; };

  app.get('/resources', async (req) => {
    const q = parse(adminResourceListSchema, req.query);
    return { resources: (await listResources(db, q)).map(adminView) };
  });

  const checkCourse = async (courseId?: string | null) => {
    if (courseId && !(await getCourse(db, courseId))) throw notFound('Course not found');
  };
  const logCourse = (actorId: string, action: string, entityId: string, data: object) => audit(db, { actorId, action, entityType: 'course', entityId, data });

  app.get('/courses', async () => ({ courses: (await listCourses(db)).map(adminCourseView) }));
  app.post('/courses', async (req, reply) => {
    const b = parse(createCourseSchema, req.body);
    const row = await createCourse(db, { ...b, description: b.description ?? null });
    await logCourse(req.user!.id, 'course.created', row.id, { title: row.title, status: row.status });
    return reply.code(201).send({ course: adminCourseView(row) });
  });
  app.patch('/courses/:id', async (req) => {
    const id = toId((req.params as { id: string }).id, 'Course');
    const b = parse(updateCourseSchema, req.body);
    const row = await updateCourse(db, id, b);
    if (!row) throw notFound('Course not found');
    await logCourse(req.user!.id, 'course.updated', id, { fields: Object.keys(b), status: row.status });
    return { course: adminCourseView(row) };
  });
  app.delete('/courses/:id', async (req, reply) => {
    const id = toId((req.params as { id: string }).id, 'Course');
    if (!(await deleteCourse(db, id))) throw notFound('Course not found');
    await logCourse(req.user!.id, 'course.deleted', id, {});
    return reply.code(204).send();
  });

  app.post('/resources', async (req, reply) => {
    const b = parse(createResourceSchema, req.body);
    await checkCourse(b.courseId);
    const row = await createResource(db, { title: b.title, youtubeId: youtubeIdFrom(b.url)!, description: b.description ?? null, status: b.status, sortOrder: b.sortOrder, createdBy: req.user!.id, courseId: b.courseId ?? null });
    await audit(db, { actorId: req.user!.id, action: 'resource.created', entityType: 'resource', entityId: row.id, data: { title: row.title, status: row.status } });
    return reply.code(201).send({ resource: adminView(row) });
  });

  app.patch('/resources/:id', async (req) => {
    const id = toId((req.params as { id: string }).id, 'Resource');
    const b = parse(updateResourceSchema, req.body);
    await checkCourse(b.courseId);
    const row = await updateResource(db, id, { title: b.title, youtubeId: b.url ? youtubeIdFrom(b.url)! : undefined, description: b.description, status: b.status, sortOrder: b.sortOrder, courseId: b.courseId });
    if (!row) throw notFound('Resource not found');
    await audit(db, { actorId: req.user!.id, action: 'resource.updated', entityType: 'resource', entityId: id, data: { fields: Object.keys(b), status: row.status } });
    return { resource: adminView(row) };
  });

  app.delete('/resources/:id', async (req, reply) => {
    const id = toId((req.params as { id: string }).id, 'Resource');
    const existing = await getResource(db, id);
    if (!existing || !(await deleteResource(db, id))) throw notFound('Resource not found');
    await audit(db, { actorId: req.user!.id, action: 'resource.deleted', entityType: 'resource', entityId: id, data: { title: existing.title } });
    return reply.code(204).send();
  });

  app.get('/training-requests', async (req) => {
    const q = parse(adminTrainingListSchema, req.query);
    const r = await listTrainingRequests(db, q);
    return { requests: r.items.map(trainingView), total: r.total, newCount: r.newCount };
  });

  app.patch('/training-requests/:id', async (req) => {
    const id = toId((req.params as { id: string }).id, 'Request');
    const b = parse(updateTrainingSchema, req.body);
    const row = await updateTrainingStatus(db, id, b.status);
    if (!row) throw notFound('Request not found');
    // The audit trail records what changed, never the person's name, email or phone.
    await audit(db, { actorId: req.user!.id, action: 'training_request.updated', entityType: 'training_request', entityId: id, data: { status: b.status } });
    return { request: trainingView(row) };
  });
};
