import type { ImageRow, ProductRow } from './model.js';

/** Where an image is served from. Public for published products; the route decides who may see anything else. */
export const imageUrl = (p: Pick<ProductRow, 'slug'>, i: Pick<ImageRow, 'id'>) => `/api/marketplace/products/${p.slug}/images/${i.id}`;

export const serializeImage = (p: ProductRow, i: ImageRow, index: number) => ({
  id: i.id,
  url: imageUrl(p, i),
  // Never empty: an image without a description still gets a usable one.
  altText: i.alt_text || `${p.name} screenshot ${index + 1}`,
  position: i.position,
});

/** The fields every listing shows, on cards and on the detail page. Whitelist: no author ids, storage keys or internal timestamps. */
const base = (p: ProductRow) => ({
  id: p.id,
  slug: p.slug,
  name: p.name,
  summary: p.summary,
  platform: p.platform,
  kind: p.kind,
  category: p.category,
  version: p.version,
  publisher: p.publisher,
  pricing: p.pricing,
  isFree: p.pricing === 'free',
  priceMinor: p.price_minor,
  currency: p.currency,
  availability: p.availability,
  status: p.status,
  publishedAt: p.published_at,
});

export const serializeCard = (p: ProductRow, images: ImageRow[]) => ({
  ...base(p),
  cover: images[0] ? serializeImage(p, images[0], 0) : null,
});

export const serializeDetail = (p: ProductRow, images: ImageRow[]) => ({
  ...base(p),
  description: p.description,
  images: images.map((i, n) => serializeImage(p, i, n)),
  updatedAt: p.updated_at,
  /** Purchasing and downloads are not part of the catalogue yet; the interface says so instead of showing a buy button. */
  purchasable: false,
});

/** Administrator view: the detail plus lifecycle fields. */
export const serializeAdmin = (p: ProductRow, images: ImageRow[]) => ({
  ...serializeDetail(p, images),
  createdAt: p.created_at,
  archivedAt: p.archived_at,
});
