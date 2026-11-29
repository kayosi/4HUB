import { randomUUID } from 'node:crypto';
import type { Db } from '../db/index.js';
import type { Availability, Category, ImageRow, Kind, Platform, Pricing, ProductRow, Sort, Status } from './model.js';
import { searchTerms } from './schemas.js';

type Q = Pick<Db, 'query'>;
// pg returns integers as numbers, but keep the mapping explicit so a driver change cannot leak strings into prices.
const map = (r: ProductRow): ProductRow => ({ ...r, price_minor: Number(r.price_minor) });

export interface NewProduct {
  slug: string; name: string; summary: string; description: string; platform: Platform; kind: Kind; category: Category; version: string;
  publisher: string; pricing: Pricing; priceMinor: number; currency: string; availability: Availability; createdBy: string; now: Date;
}

export async function insertProduct(db: Q, p: NewProduct): Promise<ProductRow> {
  const id = randomUUID();
  await db.query(
    `insert into marketplace_products (id, slug, name, summary, description, platform, kind, category, version, publisher, pricing, price_minor, currency, availability, created_by, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16)`,
    [id, p.slug, p.name, p.summary, p.description, p.platform, p.kind, p.category, p.version, p.publisher, p.pricing, p.priceMinor, p.currency, p.availability, p.createdBy, p.now],
  );
  return (await getProductById(db, id))!;
}

export const getProductById = async (db: Q, id: string) => {
  const r = (await db.query<ProductRow>('select * from marketplace_products where id = $1', [id])).rows[0];
  return r && map(r);
};
export const getProductBySlug = async (db: Q, slug: string) => {
  const r = (await db.query<ProductRow>('select * from marketplace_products where slug = $1', [slug])).rows[0];
  return r && map(r);
};

export interface ListFilter {
  /** Omit for every status (administrators only). The public catalogue always passes 'published'. */
  status?: Status;
  q?: string | undefined;
  platform?: Platform | undefined; kind?: Kind | undefined; category?: Category | undefined; pricing?: Pricing | undefined; availability?: Availability | undefined;
}

const ORDER: Record<Sort, string> = {
  newest: 'coalesce(published_at, created_at) desc, id asc',
  price_asc: 'price_minor asc, coalesce(published_at, created_at) desc, id asc',
  price_desc: 'price_minor desc, coalesce(published_at, created_at) desc, id asc',
  name: 'lower(name) asc, id asc',
};

function where(f: ListFilter): { sql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const eq = (col: string, v: unknown) => { params.push(v); clauses.push(`${col} = $${params.length}`); };
  if (f.status) eq('status', f.status);
  if (f.platform) eq('platform', f.platform);
  if (f.kind) eq('kind', f.kind);
  if (f.category) eq('category', f.category);
  if (f.pricing) eq('pricing', f.pricing);
  if (f.availability) eq('availability', f.availability);
  // Every word must appear somewhere (name, summary, description or publisher). Words are literal text, never patterns.
  for (const term of searchTerms(f.q)) {
    params.push(`%${term}%`);
    const p = `$${params.length}`;
    clauses.push(`(lower(name) like ${p} or lower(summary) like ${p} or lower(description) like ${p} or lower(publisher) like ${p})`);
  }
  return { sql: clauses.length ? `where ${clauses.join(' and ')}` : '', params };
}

/** One page plus the total number of matches, so the interface can say "24 products". */
export async function listProducts(db: Q, f: ListFilter, sort: Sort, limit: number, offset: number): Promise<{ rows: ProductRow[]; total: number }> {
  const w = where(f);
  const rows = (await db.query<ProductRow>(
    `select * from marketplace_products ${w.sql} order by ${ORDER[sort]} limit $${w.params.length + 1} offset $${w.params.length + 2}`,
    [...w.params, limit, offset],
  )).rows.map(map);
  const total = Number((await db.query<{ n: string | number }>(`select count(*) as n from marketplace_products ${w.sql}`, w.params)).rows[0]!.n);
  return { rows, total };
}

export interface ProductPatch {
  name?: string; summary?: string; description?: string; platform?: Platform; kind?: Kind; category?: Category; version?: string;
  publisher?: string; pricing?: Pricing; priceMinor?: number; availability?: Availability;
}
// Column names come from this fixed map, never from request keys.
const COLUMNS: Record<keyof ProductPatch, string> = {
  name: 'name', summary: 'summary', description: 'description', platform: 'platform', kind: 'kind', category: 'category', version: 'version',
  publisher: 'publisher', pricing: 'pricing', priceMinor: 'price_minor', availability: 'availability',
};

export async function updateProduct(db: Q, id: string, patch: ProductPatch, actorId: string, now: Date): Promise<ProductRow | undefined> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const key of Object.keys(COLUMNS) as (keyof ProductPatch)[]) {
    if (patch[key] === undefined) continue;
    params.push(patch[key]);
    sets.push(`${COLUMNS[key]} = $${params.length}`);
  }
  params.push(actorId, now);
  sets.push(`updated_by = $${params.length - 1}`, `updated_at = $${params.length}`);
  await db.query(`update marketplace_products set ${sets.join(', ')} where id = $1`, params);
  return getProductById(db, id);
}

/** Publishing keeps the first publication date (a re-published product keeps its place in "newest"). */
export async function markPublished(db: Q, id: string, actorId: string, now: Date): Promise<ProductRow | undefined> {
  await db.query(
    `update marketplace_products set status = 'published', published_at = coalesce(published_at, $2), archived_at = null, updated_by = $3, updated_at = $2 where id = $1`,
    [id, now, actorId],
  );
  return getProductById(db, id);
}
export async function markArchived(db: Q, id: string, actorId: string, now: Date): Promise<ProductRow | undefined> {
  await db.query(`update marketplace_products set status = 'archived', archived_at = $2, updated_by = $3, updated_at = $2 where id = $1`, [id, now, actorId]);
  return getProductById(db, id);
}

// ------------------------------------------------------------------------------------------------------------- images
export async function addImage(db: Q, i: { productId: string; storageKey: string; contentType: string; size: number; position: number }): Promise<ImageRow> {
  const id = randomUUID();
  await db.query(
    'insert into marketplace_product_images (id, product_id, storage_key, content_type, size_bytes, position) values ($1,$2,$3,$4,$5,$6)',
    [id, i.productId, i.storageKey, i.contentType, i.size, i.position],
  );
  return (await db.query<ImageRow>('select * from marketplace_product_images where id = $1', [id])).rows[0]!;
}

export const listImages = async (db: Q, productId: string) =>
  (await db.query<ImageRow>('select * from marketplace_product_images where product_id = $1 order by position asc, created_at asc, id asc', [productId])).rows;

export async function listImagesForProducts(db: Q, ids: string[]): Promise<Map<string, ImageRow[]>> {
  const map = new Map<string, ImageRow[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return map;
  const { rows } = await db.query<ImageRow>(
    `select * from marketplace_product_images where product_id in (${ids.map((_, i) => `$${i + 1}`).join(', ')}) order by position asc, created_at asc, id asc`, ids);
  for (const r of rows) map.get(r.product_id)!.push(r);
  return map;
}

/** Scoped to the product, so an image id from another product is simply not found. */
export const getImage = async (db: Q, productId: string, imageId: string) =>
  (await db.query<ImageRow>('select * from marketplace_product_images where id = $1 and product_id = $2', [imageId, productId])).rows[0];

export const deleteImage = (db: Q, imageId: string) => db.query('delete from marketplace_product_images where id = $1', [imageId]);
export const setImageAlt = (db: Q, imageId: string, alt: string) => db.query('update marketplace_product_images set alt_text = $2 where id = $1', [imageId, alt]);

/** Moves one image to the front and renumbers the rest, keeping their order. */
export async function makeCover(db: Q, productId: string, imageId: string): Promise<void> {
  const ordered = (await listImages(db, productId)).map((i) => i.id);
  const next = [imageId, ...ordered.filter((id) => id !== imageId)];
  for (let position = 0; position < next.length; position++) {
    await db.query('update marketplace_product_images set position = $2 where id = $1', [next[position], position]);
  }
}
