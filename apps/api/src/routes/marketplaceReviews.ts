import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireRole } from '../plugins/auth.js';
import { notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { text } from '../moderation/schemas.js';
import { getProductBySlug } from '../marketplace/repo.js';
import { idSchema, slugSchema } from '../marketplace/schemas.js';
import { findEntitlement } from '../marketplace/purchaseRepo.js';
import * as repo from '../marketplace/reviewRepo.js';
import { serializeOwnReview, serializePublicReview, serializeStaffReview, serializeSummary } from '../marketplace/reviewSerialize.js';

// Plain text only: control and invisible characters are refused, length is limited, and nothing here ever treats text as markup.
const reviewSchema = z.strictObject({ rating: z.number().int().min(1).max(5), title: text(0, 100).default(''), body: text(10, 2000, true) });
const listSchema = z.object({
  sort: z.enum(repo.REVIEW_SORTS).default('newest'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  offset: z.coerce.number().int().min(0).default(0),
});
const staffListSchema = z.object({
  status: z.enum(['published', 'hidden', 'removed']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
const noteSchema = z.strictObject({ note: text(3, 300) });

/** Ratings and reviews on a listing. Reading is public; writing needs a verified purchase, checked on the server. */
export const reviewRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const limit = { rateLimit: { max: app.config.REVIEW_WRITES_PER_MINUTE, timeWindow: '1 minute' } };
  const published = async (slug: unknown) => {
    const s = slugSchema.safeParse(slug);
    const p = s.success ? await getProductBySlug(db, s.data) : undefined;
    if (!p || p.status !== 'published') throw notFound('Product not found'); // reviews live on the public listing
    return p;
  };

  app.get('/products/:slug/reviews', async (req, reply) => {
    const product = await published((req.params as { slug: string }).slug);
    const q = parse(listSchema, req.query);
    const [{ rows, total }, summary] = await Promise.all([repo.listPublic(db, product.id, q.sort, q.limit, q.offset), repo.summarize(db, product.id)]);
    const user = req.user;
    let viewer: { entitled: boolean; canReview: boolean; canEdit: boolean; review: ReturnType<typeof serializeOwnReview> | null } | null = null;
    if (user) {
      const [owned, mine] = await Promise.all([findEntitlement(db, user.id, product.id), repo.getOwnReview(db, user.id, product.id)]);
      viewer = { entitled: !!owned, canReview: !!owned && !mine, canEdit: !!owned && mine?.status === 'published', review: mine ? serializeOwnReview(mine) : null };
    }
    reply.header('Cache-Control', 'private, no-store'); // the viewer block is personal
    return { summary: serializeSummary(summary), reviews: rows.map(serializePublicReview), total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total, sort: q.sort, viewer };
  });

  app.post('/products/:slug/reviews', { preHandler: requireAuth, config: limit }, async (req, reply) => {
    const product = await published((req.params as { slug: string }).slug);
    await app.reviews.create(req.user!.id, product, parse(reviewSchema, req.body));
    const mine = (await repo.getOwnReview(db, req.user!.id, product.id))!;
    return reply.code(201).send({ review: serializeOwnReview(mine) });
  });

  app.put('/products/:slug/reviews/mine', { preHandler: requireAuth, config: limit }, async (req) => {
    const product = await published((req.params as { slug: string }).slug);
    await app.reviews.edit(req.user!.id, product, parse(reviewSchema, req.body));
    return { review: serializeOwnReview((await repo.getOwnReview(db, req.user!.id, product.id))!) };
  });
};

/** Review moderation: moderators and administrators, enforced on the server. */
export const staffReviewRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('moderator', 'admin'));

  app.get('/reviews', async (req) => {
    const q = parse(staffListSchema, req.query);
    const { rows, total } = await repo.listStaff(db, { status: q.status }, q.limit, q.offset);
    return { reviews: rows.map(serializeStaffReview), total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total };
  });

  for (const action of ['hide', 'remove', 'restore'] as const) {
    app.post(`/reviews/:id/${action}`, async (req) => {
      const id = idSchema.safeParse((req.params as { id: string }).id);
      if (!id.success) throw notFound('Review not found');
      const { note } = parse(noteSchema, req.body);
      await app.reviews.moderate(req.user!.id, id.data, action, note);
      return { review: serializeStaffReview((await repo.getStaffReview(db, id.data))!) };
    });
  }
};
