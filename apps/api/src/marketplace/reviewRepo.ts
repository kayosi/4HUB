import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';

type Q = Pick<Db, 'query'>;
export type ReviewStatus = 'published' | 'hidden' | 'removed';
export const REVIEW_SORTS = ['newest', 'oldest', 'highest', 'lowest'] as const;
export type ReviewSort = (typeof REVIEW_SORTS)[number];

export interface ReviewRow {
  id: string; product_id: string; user_id: string; purchase_id: string; rating: number; title: string; body: string; status: ReviewStatus;
  moderated_by: string | null; moderated_at: Date | null; moderation_note: string | null; edited_at: Date | null; created_at: Date; updated_at: Date;
}
export interface PublicReviewRow extends ReviewRow { author_name: string }
export interface OwnReviewRow extends ReviewRow { purchase_valid: boolean }
export interface StaffReviewRow extends PublicReviewRow { product_name: string; product_slug: string; purchase_valid: boolean }

/** A review counts (is shown, is averaged) only while it is published AND the purchase behind it still holds. */
export const COUNTS = `r.status = 'published' and pu.status = 'completed' and pu.revoked_at is null`;
const ORDER: Record<ReviewSort, string> = {
  newest: 'r.created_at desc, r.id desc', oldest: 'r.created_at asc, r.id asc',
  highest: 'r.rating desc, r.created_at desc, r.id desc', lowest: 'r.rating asc, r.created_at desc, r.id desc',
};

export async function insertReview(db: Q, r: { productId: string; userId: string; purchaseId: string; rating: number; title: string; body: string; now: Date }): Promise<ReviewRow> {
  return (await db.query<ReviewRow>(
    `insert into marketplace_reviews (id, product_id, user_id, purchase_id, rating, title, body, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning *`,
    [randomUUID(), r.productId, r.userId, r.purchaseId, r.rating, r.title, r.body, r.now])).rows[0]!;
}
export const getReview = async (db: Q, id: string) =>
  (await db.query<ReviewRow>('select * from marketplace_reviews where id = $1', [id])).rows[0];
export const getOwnReview = async (db: Q, userId: string, productId: string) =>
  (await db.query<OwnReviewRow>(
    `select r.*, (pu.status = 'completed' and pu.revoked_at is null) as purchase_valid
       from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id where r.user_id = $1 and r.product_id = $2`, [userId, productId])).rows[0];
export async function updateReview(db: Q, id: string, p: { rating: number; title: string; body: string; purchaseId: string; now: Date }): Promise<ReviewRow | undefined> {
  return (await db.query<ReviewRow>(
    `update marketplace_reviews set rating = $2, title = $3, body = $4, purchase_id = $5, edited_at = $6, updated_at = $6 where id = $1 returning *`,
    [id, p.rating, p.title, p.body, p.purchaseId, p.now])).rows[0];
}
export async function transitionReview(
  db: Q, id: string, t: { from: ReviewStatus[]; to: ReviewStatus; by: string; note: string; at: Date },
): Promise<ReviewRow | undefined> {
  const ph = t.from.map((_, i) => `$${i + 6}`).join(', ');
  return (await db.query<ReviewRow>(
    `update marketplace_reviews set status = $2, moderated_by = $3, moderated_at = $4, moderation_note = $5, updated_at = $4 where id = $1 and status in (${ph}) returning *`,
    [id, t.to, t.by, t.at, t.note, ...t.from])).rows[0];
}

export async function listPublic(db: Q, productId: string, sort: ReviewSort, limit: number, offset: number): Promise<{ rows: PublicReviewRow[]; total: number }> {
  const from = `from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id join users u on u.id = r.user_id where r.product_id = $1 and ${COUNTS}`;
  const total = Number((await db.query<{ c: string }>(`select count(*) as c ${from}`, [productId])).rows[0]?.c ?? 0);
  const rows = (await db.query<PublicReviewRow>(`select r.*, u.display_name as author_name ${from} order by ${ORDER[sort]} limit $2 offset $3`, [productId, limit, offset])).rows;
  return { rows, total };
}

export interface RatingSummary { count: number; average: number | null; distribution: Record<1 | 2 | 3 | 4 | 5, number> }
/** Always computed from the reviews that count right now, so the average can never drift from what is shown. */
export async function summarize(db: Q, productId: string): Promise<RatingSummary> {
  const { rows } = await db.query<{ rating: number; c: string }>(
    `select r.rating, count(*) as c from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id
      where r.product_id = $1 and ${COUNTS} group by r.rating`, [productId]);
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as RatingSummary['distribution'];
  let count = 0; let sum = 0;
  for (const r of rows) { const n = Number(r.c); distribution[r.rating as 1] = n; count += n; sum += n * r.rating; }
  return { count, average: count === 0 ? null : Math.round((sum / count) * 10) / 10, distribution };
}

export async function listStaff(db: Q, f: { status?: ReviewStatus | undefined }, limit: number, offset: number): Promise<{ rows: StaffReviewRow[]; total: number }> {
  const where = f.status ? 'where r.status = $1' : '';
  const vals: unknown[] = f.status ? [f.status] : [];
  const from = `from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id join users u on u.id = r.user_id join marketplace_products p on p.id = r.product_id ${where}`;
  const total = Number((await db.query<{ c: string }>(`select count(*) as c ${from}`, vals)).rows[0]?.c ?? 0);
  const rows = (await db.query<StaffReviewRow>(
    `select r.*, u.display_name as author_name, p.name as product_name, p.slug as product_slug, (pu.status = 'completed' and pu.revoked_at is null) as purchase_valid
       ${from} order by r.created_at desc, r.id desc limit $${vals.length + 1} offset $${vals.length + 2}`, [...vals, limit, offset])).rows;
  return { rows, total };
}
export const getStaffReview = async (db: Q, id: string) =>
  (await db.query<StaffReviewRow>(
    `select r.*, u.display_name as author_name, p.name as product_name, p.slug as product_slug, (pu.status = 'completed' and pu.revoked_at is null) as purchase_valid
       from marketplace_reviews r join marketplace_purchases pu on pu.id = r.purchase_id join users u on u.id = r.user_id join marketplace_products p on p.id = r.product_id where r.id = $1`, [id])).rows[0];
