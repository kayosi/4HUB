import { randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';

type Q = Pick<Db, 'query'>;

export type LicenseStatus = 'active' | 'expired' | 'suspended' | 'revoked';
export type ReasonCode = 'refunded' | 'admin';

export interface LicenseRow {
  id: string; license_key: string; user_id: string; product_id: string; purchase_id: string; status: LicenseStatus;
  reason_code: ReasonCode | null; status_note: string | null; expires_at: Date | null; suspended_at: Date | null; revoked_at: Date | null;
  last_validated_at: Date | null; validation_count: number; last_refused_at: Date | null; issued_at: Date; created_at: Date; updated_at: Date;
}
/** A licence with what is needed to describe and judge it, joined in one query. */
export interface LicenseView extends LicenseRow {
  product_slug: string; product_name: string; product_version: string; product_platform: string;
  purchase_status: string; purchase_revoked_at: Date | null;
}
export interface AdminLicenseView extends LicenseView { user_email: string; user_name: string }

// ---------------------------------------------------------------------------------------------------- keys
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O or U, so keys survive being read aloud or retyped
/** 16 random characters (80 bits) grouped as 4H-XXXX-XXXX-XXXX-XXXX. */
export function generateLicenseKey(): string {
  const bytes = randomBytes(16);
  const chars = Array.from({ length: 16 }, (_, i) => ALPHABET[bytes[i]! % 32]!);
  return `4H-${[0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-')}`;
}
const KEY_RE = /^4H-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
/** Upper-cases and trims; returns null when the text could not be a key, so nothing malformed reaches the database. */
export const normalizeKey = (raw: string): string | null => {
  const k = raw.trim().toUpperCase();
  return KEY_RE.test(k) ? k : null;
};

// ---------------------------------------------------------------------------------------------------- queries
const VIEW_SQL = `select l.*, p.slug as product_slug, p.name as product_name, p.version as product_version, p.platform as product_platform,
        pu.status as purchase_status, pu.revoked_at as purchase_revoked_at
   from marketplace_licenses l
   join marketplace_products p on p.id = l.product_id
   join marketplace_purchases pu on pu.id = l.purchase_id`;

export async function insertLicense(db: Q, l: { userId: string; productId: string; purchaseId: string; at: Date; key?: string }): Promise<LicenseRow> {
  return (await db.query<LicenseRow>(
    `insert into marketplace_licenses (id, license_key, user_id, product_id, purchase_id, issued_at, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$6,$6) returning *`,
    [randomUUID(), l.key ?? generateLicenseKey(), l.userId, l.productId, l.purchaseId, l.at])).rows[0]!;
}
export const getLicenseByPurchase = async (db: Q, purchaseId: string) =>
  (await db.query<LicenseRow>('select * from marketplace_licenses where purchase_id = $1', [purchaseId])).rows[0];
export const getLicenseRow = async (db: Q, id: string) =>
  (await db.query<LicenseRow>('select * from marketplace_licenses where id = $1', [id])).rows[0];
export const getLicenseView = async (db: Q, id: string) =>
  (await db.query<LicenseView>(`${VIEW_SQL} where l.id = $1`, [id])).rows[0];
export const getLicenseViewByKey = async (db: Q, key: string) =>
  (await db.query<LicenseView>(`${VIEW_SQL} where l.license_key = $1`, [key])).rows[0];
export const listLicensesForUser = async (db: Q, userId: string) =>
  (await db.query<LicenseView>(`${VIEW_SQL} where l.user_id = $1 order by l.issued_at desc, l.id desc`, [userId])).rows;

/** Purchases that carry an entitlement but have no licence yet (bought before licensing existed). */
export const listUnlicensedPurchases = async (db: Q, userId: string) =>
  (await db.query<{ id: string; user_id: string; product_id: string; completed_at: Date | null }>(
    `select m.id, m.user_id, m.product_id, m.completed_at from marketplace_purchases m
       left join marketplace_licenses l on l.purchase_id = m.id
      where m.user_id = $1 and m.status = 'completed' and m.revoked_at is null and m.entitlement_key is not null and l.id is null`, [userId])).rows;

export interface AdminFilter { status?: LicenseStatus | undefined; q?: string | undefined }
export async function listLicensesAdmin(db: Q, f: AdminFilter, now: Date, limit: number, offset: number): Promise<{ rows: AdminLicenseView[]; total: number }> {
  const vals: unknown[] = [];
  const where: string[] = [];
  const add = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
  if (f.status === 'active') where.push(`l.status = 'active' and (l.expires_at is null or l.expires_at > ${add(now)})`);
  else if (f.status === 'expired') where.push(`(l.status = 'expired' or (l.status = 'active' and l.expires_at is not null and l.expires_at <= ${add(now)}))`);
  else if (f.status) where.push(`l.status = ${add(f.status)}`);
  // Literal text search: wildcard characters are removed (not escaped), which behaves the same in PostgreSQL and the test database.
  for (const term of (f.q ?? '').toLowerCase().replace(/[%_\\]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = add(`%${term}%`);
    where.push(`(lower(l.license_key) like ${p} or lower(u.email) like ${p} or lower(p.name) like ${p})`);
  }
  const clause = where.length ? `where ${where.join(' and ')}` : '';
  const from = `from marketplace_licenses l join marketplace_products p on p.id = l.product_id join marketplace_purchases pu on pu.id = l.purchase_id join users u on u.id = l.user_id ${clause}`;
  const total = Number((await db.query<{ c: string }>(`select count(*) as c ${from}`, vals)).rows[0]?.c ?? 0);
  const rows = (await db.query<AdminLicenseView>(
    `select l.*, p.slug as product_slug, p.name as product_name, p.version as product_version, p.platform as product_platform,
            pu.status as purchase_status, pu.revoked_at as purchase_revoked_at, u.email as user_email, u.display_name as user_name
       ${from} order by l.issued_at desc, l.id desc limit ${add(limit)} offset ${add(offset)}`, vals)).rows;
  return { rows, total };
}
export const getLicenseAdmin = async (db: Q, id: string) =>
  (await db.query<AdminLicenseView>(
    `select l.*, p.slug as product_slug, p.name as product_name, p.version as product_version, p.platform as product_platform,
            pu.status as purchase_status, pu.revoked_at as purchase_revoked_at, u.email as user_email, u.display_name as user_name
       from marketplace_licenses l join marketplace_products p on p.id = l.product_id join marketplace_purchases pu on pu.id = l.purchase_id
       join users u on u.id = l.user_id where l.id = $1`, [id])).rows[0];

/** Guarded status change: applies only from one of `from`. Returns the new row, or undefined if the licence was not in such a state. */
export async function transitionLicense(
  db: Q, id: string,
  t: { from: LicenseStatus[]; to: LicenseStatus; reasonCode: ReasonCode | null; note: string | null; suspendedAt: Date | null; revokedAt: Date | null },
): Promise<LicenseRow | undefined> {
  const ph = t.from.map((_, i) => `$${i + 7}`).join(', ');
  return (await db.query<LicenseRow>(
    `update marketplace_licenses set status = $2, reason_code = $3, status_note = $4, suspended_at = $5, revoked_at = coalesce($6, revoked_at), updated_at = now()
      where id = $1 and status in (${ph}) returning *`,
    [id, t.to, t.reasonCode, t.note, t.suspendedAt, t.revokedAt, ...t.from])).rows[0];
}
export async function recordValidation(db: Q, id: string, at: Date): Promise<void> {
  await db.query('update marketplace_licenses set last_validated_at = $2, validation_count = validation_count + 1 where id = $1', [id, at]);
}
/** Marks a refused check, but only if none was marked since `since`. Returns true when this call is the one to audit (bounds the audit log). */
export async function markRefused(db: Q, id: string, at: Date, since: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    'update marketplace_licenses set last_refused_at = $2 where id = $1 and (last_refused_at is null or last_refused_at <= $3) returning id', [id, at, since]);
  return rows.length > 0;
}
