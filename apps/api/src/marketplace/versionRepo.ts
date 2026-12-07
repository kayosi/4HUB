import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';

type Q = Pick<Db, 'query'>;
export type VersionStatus = 'draft' | 'published' | 'withdrawn';

export interface VersionRow {
  id: string; product_id: string; version: string; release_date: Date; release_notes: string; platform_notes: string; status: VersionStatus;
  published_at: Date | null; withdrawn_at: Date | null; withdraw_note: string | null; created_by: string; created_at: Date; updated_at: Date;
}

export async function insertVersion(
  db: Q, v: { productId: string; version: string; releaseDate: Date; releaseNotes: string; platformNotes: string; createdBy: string; now: Date },
): Promise<VersionRow> {
  return (await db.query<VersionRow>(
    `insert into marketplace_versions (id, product_id, version, release_date, release_notes, platform_notes, created_by, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning *`,
    [randomUUID(), v.productId, v.version, v.releaseDate, v.releaseNotes, v.platformNotes, v.createdBy, v.now])).rows[0]!;
}
export const getVersion = async (db: Q, id: string) =>
  (await db.query<VersionRow>('select * from marketplace_versions where id = $1', [id])).rows[0];
/** Newest release first: by release date, then when it was published. The first published one is "the latest". */
export const listVersions = async (db: Q, productId: string, statuses?: VersionStatus[]) => {
  const where = statuses ? ` and status in (${statuses.map((_, i) => `$${i + 2}`).join(', ')})` : '';
  return (await db.query<VersionRow>(
    `select * from marketplace_versions where product_id = $1${where} order by release_date desc, published_at desc, created_at desc, id desc`, [productId, ...(statuses ?? [])])).rows;
};
export async function updateVersion(db: Q, id: string, p: { version?: string; releaseDate?: Date; releaseNotes?: string; platformNotes?: string }): Promise<VersionRow | undefined> {
  const sets: string[] = []; const vals: unknown[] = [id];
  const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (p.version !== undefined) add('version', p.version);
  if (p.releaseDate !== undefined) add('release_date', p.releaseDate);
  if (p.releaseNotes !== undefined) add('release_notes', p.releaseNotes);
  if (p.platformNotes !== undefined) add('platform_notes', p.platformNotes);
  sets.push('updated_at = now()');
  return (await db.query<VersionRow>(`update marketplace_versions set ${sets.join(', ')} where id = $1 returning *`, vals)).rows[0];
}
export async function transitionVersion(
  db: Q, id: string, t: { from: VersionStatus[]; to: VersionStatus; at: Date; note?: string | null },
): Promise<VersionRow | undefined> {
  const ph = t.from.map((_, i) => `$${i + 4}`).join(', ');
  return (await db.query<VersionRow>(
    `update marketplace_versions set status = $2,
            published_at = case when $2 = 'published' then coalesce(published_at, $3) else published_at end,
            withdrawn_at = case when $2 = 'withdrawn' then $3 else null end,
            withdraw_note = case when $2 = 'withdrawn' then $${t.from.length + 4} else null end,
            updated_at = now()
      where id = $1 and status in (${ph}) returning *`,
    [id, t.to, t.at, ...t.from, t.note ?? null])).rows[0];
}
export const deleteVersion = async (db: Q, id: string) => void (await db.query('delete from marketplace_versions where id = $1', [id]));

/** Keeps the listing's displayed version equal to its latest published release (it is left alone while nothing is published). */
export async function syncProductVersion(db: Q, productId: string): Promise<string | null> {
  const [latest] = await listVersions(db, productId, ['published']);
  if (!latest) return null;
  await db.query('update marketplace_products set version = $2, updated_at = now() where id = $1 and version <> $2', [productId, latest.version]);
  return latest.version;
}
