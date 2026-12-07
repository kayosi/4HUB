import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';

type Q = Pick<Db, 'query'>;

export type PurchaseStatus = 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded';
export type PurchaseSource = 'payment' | 'free';

export interface ProductSnapshot { name: string; slug: string; version: string; platform: string; kind: string }

export interface PurchaseRow {
  id: string;
  user_id: string;
  product_id: string;
  source: PurchaseSource;
  status: PurchaseStatus;
  payment_id: string | null;
  amount_minor: number;
  currency: string;
  product_snapshot: ProductSnapshot;
  entitlement_key: string | null;
  completed_at: Date | null;
  revoked_at: Date | null;
  revoke_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export const entitlementKey = (userId: string, productId: string) => `${userId}:${productId}`;

export async function insertPurchase(
  db: Q,
  p: {
    id?: string; userId: string; productId: string; source: PurchaseSource; status: PurchaseStatus; paymentId: string | null;
    amountMinor: number; currency: string; snapshot: ProductSnapshot; entitlementKey: string | null; completedAt: Date | null; now: Date;
  },
): Promise<PurchaseRow> {
  return (await db.query<PurchaseRow>(
    `insert into marketplace_purchases (id, user_id, product_id, source, status, payment_id, amount_minor, currency, product_snapshot, entitlement_key, completed_at, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) returning *`,
    [p.id ?? randomUUID(), p.userId, p.productId, p.source, p.status, p.paymentId, p.amountMinor, p.currency, JSON.stringify(p.snapshot), p.entitlementKey, p.completedAt, p.now],
  )).rows[0]!;
}

export const getPurchase = async (db: Q, id: string) =>
  (await db.query<PurchaseRow>('select * from marketplace_purchases where id = $1', [id])).rows[0];
export const getPurchaseByPayment = async (db: Q, paymentId: string) =>
  (await db.query<PurchaseRow>('select * from marketplace_purchases where payment_id = $1', [paymentId])).rows[0];

/** THE entitlement rule: a completed purchase that has not been revoked. Nothing else grants a download. */
export const findEntitlement = async (db: Q, userId: string, productId: string) =>
  (await db.query<PurchaseRow>(
    `select * from marketplace_purchases where user_id = $1 and product_id = $2 and status = 'completed' and revoked_at is null
      order by completed_at desc limit 1`, [userId, productId])).rows[0];

/** A payment this member started for this product that is still waiting for the provider. */
export const findPendingSince = async (db: Q, userId: string, productId: string, since: Date) =>
  (await db.query<PurchaseRow>(
    `select * from marketplace_purchases where user_id = $1 and product_id = $2 and status = 'pending' and created_at > $3
      order by created_at desc limit 1`, [userId, productId, since])).rows[0];

/** Guarded status change: applies only when the purchase is currently in one of `from`. Returns the row or undefined. */
export async function transitionPurchase(
  db: Q, id: string,
  t: { from: PurchaseStatus[]; to: PurchaseStatus; entitlementKey?: string | null; completedAt?: Date | null; revokedAt?: Date | null; revokeReason?: string | null },
): Promise<PurchaseRow | undefined> {
  const ph = t.from.map((_, i) => `$${i + 7}`).join(', ');
  return (await db.query<PurchaseRow>(
    `update marketplace_purchases set status = $2, entitlement_key = $3, completed_at = coalesce($4, completed_at),
            revoked_at = $5, revoke_reason = $6, updated_at = now()
      where id = $1 and status in (${ph}) returning *`,
    [id, t.to, t.entitlementKey ?? null, t.completedAt ?? null, t.revokedAt ?? null, t.revokeReason ?? null, ...t.from],
  )).rows[0];
}

export interface HistoryRow extends PurchaseRow { payment_status: string | null; product_status: string }
export async function listPurchasesForUser(db: Q, userId: string, limit: number, offset: number): Promise<{ rows: HistoryRow[]; total: number }> {
  const rows = (await db.query<HistoryRow>(
    `select m.*, pay.status as payment_status, p.status as product_status
       from marketplace_purchases m
       join marketplace_products p on p.id = m.product_id
       left join payments pay on pay.id = m.payment_id
      where m.user_id = $1 order by m.created_at desc, m.id desc limit $2 offset $3`, [userId, limit, offset])).rows;
  const total = Number((await db.query<{ c: string }>('select count(*) as c from marketplace_purchases where user_id = $1', [userId])).rows[0]?.c ?? 0);
  return { rows, total };
}
/** Number of active (completed, not revoked) products a member holds, for the dashboard. */
export const countEntitlements = async (db: Q, userId: string) =>
  Number((await db.query<{ c: string }>(`select count(*) as c from marketplace_purchases where user_id = $1 and status = 'completed' and revoked_at is null`, [userId])).rows[0]?.c ?? 0);

// ------------------------------------------------------------------ files
export interface FileRow {
  id: string; product_id: string; version_id: string | null; storage_key: string; file_name: string; extension: string; size_bytes: number;
  sha256: string; created_by: string; created_at: Date;
}
export async function insertFile(
  db: Q, f: { productId: string; versionId?: string | null; storageKey: string; fileName: string; extension: string; size: number; sha256: string; createdBy: string; now: Date },
): Promise<FileRow> {
  return (await db.query<FileRow>(
    `insert into marketplace_product_files (id, product_id, version_id, storage_key, file_name, extension, size_bytes, sha256, created_by, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [randomUUID(), f.productId, f.versionId ?? null, f.storageKey, f.fileName, f.extension, f.size, f.sha256, f.createdBy, f.now])).rows[0]!;
}
/** The product's OWN files (not tied to a release). Release files are listed with their version. */
export const listFiles = async (db: Q, productId: string) =>
  (await db.query<FileRow>('select * from marketplace_product_files where product_id = $1 and version_id is null order by created_at asc, id asc', [productId])).rows;
export const listVersionFiles = async (db: Q, versionId: string) =>
  (await db.query<FileRow>('select * from marketplace_product_files where version_id = $1 order by created_at asc, id asc', [versionId])).rows;
export async function listFilesForVersions(db: Q, versionIds: string[]): Promise<Map<string, FileRow[]>> {
  const out = new Map<string, FileRow[]>(versionIds.map((id) => [id, []]));
  if (versionIds.length === 0) return out;
  const { rows } = await db.query<FileRow>(
    `select * from marketplace_product_files where version_id in (${versionIds.map((_, i) => `$${i + 1}`).join(', ')}) order by created_at asc, id asc`, versionIds);
  for (const r of rows) out.get(r.version_id!)!.push(r);
  return out;
}
/** Always scoped to the product, so a file id from another product (or a guessed one) finds nothing. */
export const getFile = async (db: Q, productId: string, fileId: string) =>
  (await db.query<FileRow>('select * from marketplace_product_files where product_id = $1 and id = $2', [productId, fileId])).rows[0];
export const deleteFile = async (db: Q, id: string) => void (await db.query('delete from marketplace_product_files where id = $1', [id]));
/** How many files a buyer could actually download: the product's own files plus those of PUBLISHED versions. */
export async function countFilesForProducts(db: Q, productIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>(productIds.map((id) => [id, 0]));
  if (productIds.length === 0) return out;
  const { rows } = await db.query<{ product_id: string; c: string }>(
    `select f.product_id, count(*) as c from marketplace_product_files f
       left join marketplace_versions v on v.id = f.version_id
      where f.product_id in (${productIds.map((_, i) => `$${i + 1}`).join(', ')}) and (f.version_id is null or v.status = 'published')
      group by f.product_id`, productIds);
  for (const r of rows) out.set(r.product_id, Number(r.c));
  return out;
}
/** The files to offer as "what you get now": the product's own files plus those of its latest published version. */
export async function listCurrentFilesForProducts(db: Q, productIds: string[]): Promise<Map<string, FileRow[]>> {
  const out = new Map<string, FileRow[]>(productIds.map((id) => [id, []]));
  if (productIds.length === 0) return out;
  const ph = productIds.map((_, i) => `$${i + 1}`).join(', ');
  const own = (await db.query<FileRow>(`select * from marketplace_product_files where version_id is null and product_id in (${ph}) order by created_at asc, id asc`, productIds)).rows;
  for (const r of own) out.get(r.product_id)!.push(r);
  const latest = new Map<string, string>();
  const versions = (await db.query<{ id: string; product_id: string }>(
    `select id, product_id from marketplace_versions where status = 'published' and product_id in (${ph}) order by release_date desc, published_at desc, id desc`, productIds)).rows;
  for (const v of versions) if (!latest.has(v.product_id)) latest.set(v.product_id, v.id);
  const byVersion = await listFilesForVersions(db, [...latest.values()]);
  for (const [productId, versionId] of latest) out.get(productId)!.push(...(byVersion.get(versionId) ?? []));
  return out;
}

// ------------------------------------------------------------------ downloads
export async function insertDownload(db: Q, d: { userId: string; productId: string; purchaseId: string | null; fileId: string; fileName: string; now: Date }): Promise<void> {
  await db.query(
    `insert into marketplace_downloads (id, user_id, product_id, purchase_id, file_id, file_name, created_at) values ($1,$2,$3,$4,$5,$6,$7)`,
    [randomUUID(), d.userId, d.productId, d.purchaseId, d.fileId, d.fileName, d.now]);
}
export const countDownloadsSince = async (db: Q, userId: string, productId: string, since: Date) =>
  Number((await db.query<{ c: string }>(
    'select count(*) as c from marketplace_downloads where user_id = $1 and product_id = $2 and purchase_id is not null and created_at > $3', [userId, productId, since])).rows[0]?.c ?? 0);
export async function downloadStats(db: Q, purchaseIds: string[]): Promise<Map<string, { count: number; last: Date | null }>> {
  const out = new Map<string, { count: number; last: Date | null }>(purchaseIds.map((id) => [id, { count: 0, last: null }]));
  if (purchaseIds.length === 0) return out;
  const { rows } = await db.query<{ purchase_id: string; c: string; last: Date }>(
    `select purchase_id, count(*) as c, max(created_at) as last from marketplace_downloads
      where purchase_id in (${purchaseIds.map((_, i) => `$${i + 1}`).join(', ')}) group by purchase_id`, purchaseIds);
  for (const r of rows) out.set(r.purchase_id, { count: Number(r.c), last: r.last });
  return out;
}
