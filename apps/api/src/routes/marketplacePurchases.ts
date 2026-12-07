import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../plugins/auth.js';
import { AppError, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { pageSchema } from '../signals/schemas.js';
import { serializePayment } from '../billing/serialize.js';
import { getProductBySlug } from '../marketplace/repo.js';
import { idSchema, slugSchema } from '../marketplace/schemas.js';
import type { ProductRow } from '../marketplace/model.js';
import * as repo from '../marketplace/purchaseRepo.js';
import { getVersion } from '../marketplace/versionRepo.js';
import { serializeBuyerFile, serializeHistoryItem, serializePurchase } from '../marketplace/purchaseSerialize.js';

const purchaseSchema = z
  .object({
    provider: z.string().trim().min(1).max(30).optional(),
    phoneNumber: z.string().trim().min(5).max(20).optional(),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, 'Invalid idempotency key').optional(),
  })
  // .strict(): a request that tries to supply a price, amount, currency, status or entitlement is rejected, not silently trimmed.
  .strict();

/**
 * Getting and downloading marketplace products (members only). The catalogue (routes/marketplace.ts) stays read-only and public;
 * everything that costs money or hands out a file lives here and goes through MarketplacePurchases (purchaseService.ts).
 */
const marketplacePurchaseRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  const svc = app.purchases;

  const bySlug = async (slug: unknown): Promise<ProductRow | undefined> => {
    const s = slugSchema.safeParse(slug);
    return s.success ? getProductBySlug(db, s.data) : undefined;
  };

  // ------------------------------------------------------------------------------------------------ purchase / acquire
  app.post('/products/:slug/purchase', { preHandler: requireAuth, config: { rateLimit: { max: app.config.BILLING_RATE_LIMIT_MAX, timeWindow: '1 minute' } } }, async (req, reply) => {
    const product = await bySlug((req.params as { slug: string }).slug);
    if (!product || product.status !== 'published') throw notFound('Product not found'); // only listed products can be bought
    const body = parse(purchaseSchema, req.body ?? {});
    const r = await svc.acquire(req.user!, product, body);
    if (r.kind === 'free') return reply.code(r.created ? 201 : 200).send({ purchase: serializePurchase(r.purchase), payment: null, action: null });
    return reply.code(r.created ? 201 : 200).send({ purchase: serializePurchase(r.purchase), payment: serializePayment(r.payment), action: r.action });
  });

  // ------------------------------------------------------------------------------------------------ what can I do with this product?
  app.get('/products/:slug/access', { preHandler: requireAuth }, async (req) => {
    const product = await bySlug((req.params as { slug: string }).slug);
    if (!product) throw notFound('Product not found');
    const user = req.user!;
    const a = await svc.access(user.id, product);
    // A draft or archived listing is unknown to everyone except its owner-buyers and administrators.
    if (product.status !== 'published' && !a.purchase && user.role !== 'admin') throw notFound('Product not found');
    const deliverable = ((await repo.countFilesForProducts(db, [product.id])).get(product.id) ?? 0) > 0;
    return {
      access: {
        owned: !!a.purchase,
        purchase: a.purchase ? serializePurchase(a.purchase) : null,
        pendingPaymentId: a.pendingPaymentId,
        acquirable: !a.purchase && product.status === 'published' && product.availability === 'available' && deliverable,
        files: a.files.map(serializeBuyerFile),
        downloadsPaused: a.downloadsPaused,
      },
    };
  });

  // ------------------------------------------------------------------------------------------------ my purchases
  app.get('/purchases', { preHandler: requireAuth }, async (req) => {
    const q = parse(pageSchema, req.query);
    const { rows, total } = await repo.listPurchasesForUser(db, req.user!.id, q.limit, q.offset);
    const ids = [...new Set(rows.map((r) => r.product_id))];
    const [files, stats] = await Promise.all([repo.listCurrentFilesForProducts(db, ids), repo.downloadStats(db, rows.map((r) => r.id))]);
    return {
      purchases: rows.map((r) => serializeHistoryItem(r, files.get(r.product_id) ?? [], stats.get(r.id)!)),
      total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total,
    };
  });

  // ------------------------------------------------------------------------------------------------ protected download
  app.get('/products/:slug/files/:fileId/download', {
    preHandler: requireAuth,
    config: { rateLimit: { max: app.config.MARKETPLACE_DOWNLOADS_PER_MINUTE, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { slug, fileId } = req.params as { slug: string; fileId: string };
    const product = await bySlug(slug);
    const fid = idSchema.safeParse(fileId);
    if (!product || !fid.success) throw notFound('File not found');
    let purchase;
    try {
      purchase = await svc.authorizeDownload(req.user!.id, product);
    } catch (e) {
      // Someone who does not own an unlisted product must not learn that it exists.
      if (e instanceof AppError && e.code === 'PURCHASE_REQUIRED' && product.status !== 'published') throw notFound('File not found');
      throw e;
    }
    const file = await repo.getFile(db, product.id, fid.data); // scoped to the product: another product's file id finds nothing
    if (!file) throw notFound('File not found');
    if (file.version_id) {
      // A release's files follow the release: drafts do not exist for buyers, withdrawn releases are explained but cannot be downloaded.
      const version = await getVersion(db, file.version_id);
      if (!version || version.status === 'draft') throw notFound('File not found');
      if (version.status === 'withdrawn') throw new AppError(404, 'VERSION_UNAVAILABLE', `Version ${version.version} has been withdrawn and can no longer be downloaded. Please use the latest version.`);
    }
    let data: Buffer;
    try {
      data = await app.storage.get(file.storage_key);
    } catch (err) {
      // The record exists but the bytes do not (lost or moved). Tell the buyer plainly; the download is not counted against their limit.
      req.log.error({ err, productId: product.id, fileId: file.id }, 'protected file missing from storage');
      throw new AppError(404, 'FILE_UNAVAILABLE', 'This file is temporarily unavailable. Please contact support.');
    }
    await svc.recordDownload(req.user!.id, purchase, file);
    return reply
      .header('Content-Type', 'application/octet-stream') // never the uploaded type: the browser must save it, not run or render it
      .header('Content-Disposition', `attachment; filename="${file.file_name}"`) // the name was sanitised on upload (no quotes, no path)
      .header('Content-Length', data.length)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });
};
export default marketplacePurchaseRoutes;
