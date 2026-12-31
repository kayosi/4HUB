import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';

type Q = Pick<Db, 'query'>;

export interface ResourceRow {
  id: string; title: string; description: string | null; youtube_id: string; status: 'draft' | 'published';
  sort_order: number; course_id: string | null; created_by: string | null; created_at: Date; updated_at: Date;
}
export interface TrainingRow {
  id: string; user_id: string | null; name: string; email: string; phone: string | null; level: string; interest: string;
  message: string | null; status: 'new' | 'contacted' | 'closed'; created_at: Date; updated_at: Date;
}

export async function listResources(db: Q, o: { status?: string; limit?: number; offset?: number } = {}): Promise<ResourceRow[]> {
  const p: unknown[] = []; let where = '';
  if (o.status) { p.push(o.status); where = `where status = $${p.length}`; }
  p.push(o.limit ?? 100, o.offset ?? 0);
  const { rows } = await db.query<ResourceRow>(`select * from resources ${where} order by sort_order asc, created_at desc, id asc limit $${p.length - 1} offset $${p.length}`, p);
  return rows;
}
export async function countResources(db: Q): Promise<number> {
  const { rows } = await db.query<{ n: string }>('select count(*) as n from resources');
  return Number(rows[0]?.n ?? 0);
}
export async function getResource(db: Q, id: string): Promise<ResourceRow | undefined> {
  return (await db.query<ResourceRow>('select * from resources where id = $1', [id])).rows[0];
}
export async function createResource(db: Q, a: { title: string; youtubeId: string; description: string | null; status: string; sortOrder: number; createdBy: string; courseId: string | null }): Promise<ResourceRow> {
  const { rows } = await db.query<ResourceRow>(
    'insert into resources (id, title, description, youtube_id, status, sort_order, created_by, course_id) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *',
    [randomUUID(), a.title, a.description, a.youtubeId, a.status, a.sortOrder, a.createdBy, a.courseId]);
  return rows[0]!;
}
export async function updateResource(db: Q, id: string, patch: { title?: string; youtubeId?: string; description?: string | null; status?: string; sortOrder?: number; courseId?: string | null }): Promise<ResourceRow | undefined> {
  const cols: Record<string, unknown> = { title: patch.title, youtube_id: patch.youtubeId, description: patch.description, status: patch.status, sort_order: patch.sortOrder, course_id: patch.courseId };
  const sets: string[] = []; const p: unknown[] = [];
  for (const [col, v] of Object.entries(cols)) if (v !== undefined) { p.push(v); sets.push(`${col} = $${p.length}`); } // column names come from this fixed object, never from the request
  p.push(id);
  const { rows } = await db.query<ResourceRow>(`update resources set ${sets.join(', ')}, updated_at = now() where id = $${p.length} returning *`, p);
  return rows[0];
}
export async function deleteResource(db: Q, id: string): Promise<boolean> {
  return ((await db.query('delete from resources where id = $1', [id])).rowCount ?? 0) > 0;
}

export async function hasOpenTrainingRequest(db: Q, email: string, since: Date): Promise<boolean> {
  const { rows } = await db.query('select 1 as hit from training_requests where email = $1 and status = $2 and created_at >= $3 limit 1', [email, 'new', since]);
  return rows.length > 0;
}
export async function createTrainingRequest(db: Q, a: { userId: string | null; name: string; email: string; phone?: string; level: string; interest: string; message?: string }): Promise<TrainingRow> {
  const { rows } = await db.query<TrainingRow>(
    'insert into training_requests (id, user_id, name, email, phone, level, interest, message) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *',
    [randomUUID(), a.userId, a.name, a.email, a.phone ?? null, a.level, a.interest, a.message || null]);
  return rows[0]!;
}
export async function listTrainingRequests(db: Q, o: { status?: string; limit: number; offset: number }): Promise<{ items: TrainingRow[]; total: number; newCount: number }> {
  const p: unknown[] = []; let where = '';
  if (o.status) { p.push(o.status); where = `where status = $1`; }
  const total = Number((await db.query<{ n: string }>(`select count(*) as n from training_requests ${where}`, p)).rows[0]?.n ?? 0);
  const newCount = Number((await db.query<{ n: string }>("select count(*) as n from training_requests where status = 'new'")).rows[0]?.n ?? 0);
  p.push(o.limit, o.offset);
  const { rows } = await db.query<TrainingRow>(`select * from training_requests ${where} order by created_at desc, id asc limit $${p.length - 1} offset $${p.length}`, p);
  return { items: rows, total, newCount };
}
export async function updateTrainingStatus(db: Q, id: string, status: string): Promise<TrainingRow | undefined> {
  return (await db.query<TrainingRow>('update training_requests set status = $2, updated_at = now() where id = $1 returning *', [id, status])).rows[0];
}

export interface CourseRow { id: string; title: string; description: string | null; level: string; status: 'draft' | 'published'; sort_order: number }
export async function listCourses(db: Q, publishedOnly = false): Promise<CourseRow[]> {
  return (await db.query<CourseRow>(`select * from courses where structured = false ${publishedOnly ? "and status = 'published'" : ''} order by sort_order, title, id limit 100`)).rows;
}
export async function getCourse(db: Q, id: string): Promise<CourseRow | undefined> {
  return (await db.query<CourseRow>('select * from courses where id = $1 and structured = false', [id])).rows[0];
}
export async function createCourse(db: Q, a: { title: string; description: string | null; level: string; status: string; sortOrder: number }): Promise<CourseRow> {
  return (await db.query<CourseRow>('insert into courses (id, title, description, level, status, sort_order) values ($1,$2,$3,$4,$5,$6) returning *',
    [randomUUID(), a.title, a.description, a.level, a.status, a.sortOrder])).rows[0]!;
}
export async function updateCourse(db: Q, id: string, patch: { title?: string; description?: string | null; level?: string; status?: string; sortOrder?: number }): Promise<CourseRow | undefined> {
  const cols: Record<string, unknown> = { title: patch.title, description: patch.description, level: patch.level, status: patch.status, sort_order: patch.sortOrder };
  const sets: string[] = []; const p: unknown[] = [];
  for (const [col, v] of Object.entries(cols)) if (v !== undefined) { p.push(v); sets.push(`${col} = $${p.length}`); }
  p.push(id);
  return (await db.query<CourseRow>(`update courses set ${sets.join(', ')}, updated_at = now() where id = $${p.length} and structured = false returning *`, p)).rows[0];
}
export async function deleteCourse(db: Q, id: string): Promise<boolean> {
  await db.query('update resources set course_id = null where course_id = $1', [id]);
  return ((await db.query('delete from courses where id = $1 and structured = false', [id])).rowCount ?? 0) > 0;
}
