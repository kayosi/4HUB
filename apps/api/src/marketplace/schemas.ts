import { z } from 'zod';
import { badRequest } from '../errors.js';
import { text } from '../moderation/schemas.js';
import { slugSchema } from '../rooms/schemas.js';
import { AVAILABILITIES, CATEGORIES, KINDS, PLATFORMS, PRICINGS, SORTS, STATUSES, type Pricing } from './model.js';

/** 1.2, 2.0.1, v3, 1.0.0-beta1: what an EA version number looks like. */
export const versionSchema = z.string().trim().min(1, 'Required').max(20)
  .regex(/^v?\d+(\.\d+){0,3}([-+][0-9A-Za-z.]+)?$/, 'Use a version number such as 1.2 or 2.0.1');
/** Prices are integer minor units. The ceiling keeps a typo from becoming a million-unit price. */
const priceMinor = z.number().int().min(0).max(100_000_000);

const fields = {
  name: text(3, 100),
  summary: text(10, 200),
  description: text(20, 5000, true),
  platform: z.enum(PLATFORMS),
  kind: z.enum(KINDS),
  category: z.enum(CATEGORIES),
  version: versionSchema,
  publisher: text(2, 80),
  pricing: z.enum(PRICINGS),
  priceMinor,
  availability: z.enum(AVAILABILITIES),
};

/**
 * Strict: status, currency, timestamps, author and slug-after-creation can never come from a client. A new product is always a
 * draft priced in the marketplace currency; publishing is a separate, checked action.
 */
export const createProductSchema = z.strictObject({
  name: fields.name,
  slug: slugSchema.optional(),
  summary: fields.summary,
  description: fields.description,
  platform: fields.platform,
  kind: fields.kind,
  category: fields.category,
  version: fields.version,
  publisher: fields.publisher,
  pricing: fields.pricing,
  priceMinor: fields.priceMinor.optional(),
  availability: fields.availability.optional(),
});

export const updateProductSchema = z
  .strictObject({
    name: fields.name, summary: fields.summary, description: fields.description, platform: fields.platform, kind: fields.kind,
    category: fields.category, version: fields.version, publisher: fields.publisher, pricing: fields.pricing, priceMinor: fields.priceMinor,
    availability: fields.availability,
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, { message: 'Provide at least one field to change' });

/** Free means exactly zero; paid means a real price. Checked on the final (merged) values for create and edit. */
export function resolvePricing(pricing: Pricing, priceMinorInput: number | undefined, current?: { pricing: Pricing; price_minor: number }): number {
  if (pricing === 'free') {
    if (priceMinorInput !== undefined && priceMinorInput !== 0) throw badRequest('Validation failed', { priceMinor: 'A free product cannot have a price' });
    return 0;
  }
  // Paid: use the supplied price, or keep the existing one when only other fields change.
  const price = priceMinorInput ?? (current?.pricing === 'paid' ? current.price_minor : undefined);
  if (price === undefined || price <= 0) throw badRequest('Validation failed', { priceMinor: 'Enter a price greater than zero for a paid product' });
  return price;
}

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

/** Search text and facets for browsing. Defaults are chosen so an empty query is the newest page of the catalogue. */
export const publicListQuerySchema = z.object({
  q: optionalText(100),
  platform: z.enum(PLATFORMS).optional(),
  kind: z.enum(KINDS).optional(),
  category: z.enum(CATEGORIES).optional(),
  pricing: z.enum(PRICINGS).optional(),
  availability: z.enum(AVAILABILITIES).optional(),
  sort: z.enum(SORTS).default('newest'),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export const adminListQuerySchema = publicListQuerySchema.extend({ status: z.enum([...STATUSES, 'all']).default('all') });

export const imagePatchSchema = z
  .strictObject({ altText: text(0, 150).optional(), makeCover: z.literal(true).optional() })
  .refine((o) => o.altText !== undefined || o.makeCover !== undefined, { message: 'Provide altText or makeCover' });

export const idSchema = z.string().uuid();
export { slugSchema };

/**
 * Turns what a person typed into safe, literal search terms. `%`, `_` and `\` are LIKE wildcards/escapes, so they are removed
 * (they act as word breaks): search text can then never behave as a pattern, and behaves identically on every database.
 */
export function searchTerms(q: string | undefined): string[] {
  if (!q) return [];
  return q.toLowerCase().replace(/[%_\\]/g, ' ').split(/\s+/).filter(Boolean).map((t) => t.slice(0, 50)).slice(0, 5);
}
