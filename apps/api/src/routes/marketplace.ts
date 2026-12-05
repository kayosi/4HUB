import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { requireRole } from '../plugins/auth.js';
import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { withTransaction } from '../db/index.js';
import { audit } from '../billing/repo.js';
import { sniffImage } from '../storage/index.js';
import { slugify } from '../rooms/schemas.js';
import { MAX_IMAGES_PER_PRODUCT, type ProductRow } from '../marketplace/model.js';
import {
  addImage, deleteImage, getImage, getProductById, getProductBySlug, insertProduct, listImages, listImagesForProducts, listProducts, makeCover,
  markArchived, markPublished, setImageAlt, updateProduct, type ListFilter, type ProductPatch,
} from '../marketplace/repo.js';
import {
  adminListQuerySchema, createProductSchema, idSchema, imagePatchSchema, publicListQuerySchema, resolvePricing, slugSchema, updateProductSchema,
} from '../marketplace/schemas.js';
import { serializeAdmin, serializeCard, serializeDetail } from '../marketplace/serialize.js';
import { countFilesForProducts } from '../marketplace/purchaseRepo.js';

const UPLOAD_BODY_LIMIT = 40 * 1024 * 1024;
const pgCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

/** Only the fields of a query that narrow the catalogue (everything except paging and sorting). */
const filterOf = (q: { q?: string | undefined; platform?: ListFilter['platform']; kind?: ListFilter['kind']; category?: ListFilter['category']; pricing?: ListFilter['pricing']; availability?: ListFilter['availability'] }): ListFilter =>
  ({ q: q.q, platform: q.platform, kind: q.kind, category: q.category, pricing: q.pricing, availability: q.availability });

/**
 * The public catalogue: browse, search, filter and view listings. Only published products exist here, for everyone, signed in or not;
 * administrators can also open drafts and archived listings to preview them. Nothing in this file can buy or download anything:
 * purchases and protected downloads live in routes/marketplacePurchases.ts.
 */
const marketplaceRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;

  /** A product the viewer may see: published for everyone, any status for administrators. Anything else does not exist. */
  async function loadVisible(req: FastifyRequest, slugParam: unknown): Promise<ProductRow> {
    const slug = slugSchema.safeParse(slugParam);
    const product = slug.success ? await getProductBySlug(db, slug.data) : undefined;
    if (!product || (product.status !== 'published' && req.user?.role !== 'admin')) throw notFound('Product not found');
    return product;
  }

  app.get('/products', async (req) => {
    const q = parse(publicListQuerySchema, req.query);
    const { rows, total } = await listProducts(db, { ...filterOf(q), status: 'published' }, q.sort, q.limit, q.offset);
    const images = await listImagesForProducts(db, rows.map((r) => r.id));
    return {
      products: rows.map((r) => serializeCard(r, images.get(r.id)!)),
      total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total,
      /** The one currency every listing is priced in, so screens can label prices before any product exists. */
      currency: app.config.MARKETPLACE_CURRENCY,
    };
  });

  app.get('/products/:slug', async (req) => {
    const p = await loadVisible(req, (req.params as { slug: string }).slug);
    const deliverable = ((await countFilesForProducts(db, [p.id])).get(p.id) ?? 0) > 0;
    return { product: serializeDetail(p, await listImages(db, p.id), deliverable) };
  });

  app.get('/products/:slug/images/:imageId', async (req, reply) => {
    const { slug, imageId } = req.params as { slug: string; imageId: string };
    const p = await loadVisible(req, slug);
    const id = idSchema.safeParse(imageId);
    const img = id.success ? await getImage(db, p.id, id.data) : undefined; // scoped to this product
    if (!img) throw notFound('Image not found');
    const data = await app.storage.get(img.storage_key);
    return reply
      .header('Content-Type', img.content_type)
      .header('Content-Disposition', 'inline')
      // Published screenshots are public marketing; a draft or archived one is only ever shown to an administrator.
      .header('Cache-Control', p.status === 'published' ? 'public, max-age=300' : 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .send(data);
  });
};
export default marketplaceRoutes;

/** Listing management. Administrators only, enforced here on the server; the interface merely hides the controls. */
export const adminMarketplaceRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));

  const load = async (id: unknown): Promise<ProductRow> => {
    const parsed = idSchema.safeParse(id);
    const p = parsed.success ? await getProductById(db, parsed.data) : undefined;
    if (!p) throw notFound('Product not found');
    return p;
  };
  const view = async (p: ProductRow) => ({ product: serializeAdmin(p, await listImages(db, p.id)) });
  const slugTaken = () => conflict('A product with this URL name already exists');

  app.get('/products', async (req) => {
    const q = parse(adminListQuerySchema, req.query);
    const { rows, total } = await listProducts(db, { ...filterOf(q), ...(q.status === 'all' ? {} : { status: q.status }) }, q.sort, q.limit, q.offset);
    const images = await listImagesForProducts(db, rows.map((r) => r.id));
    return {
      products: rows.map((r) => serializeAdmin(r, images.get(r.id)!)), total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total,
      currency: app.config.MARKETPLACE_CURRENCY,
    };
  });

  app.get('/products/:id', async (req) => view(await load((req.params as { id: string }).id)));

  app.post('/products', async (req, reply) => {
    const body = parse(createProductSchema, req.body);
    const priceMinor = resolvePricing(body.pricing, body.priceMinor);
    const slug = body.slug ?? slugify(body.name);
    if (slug.length < 3) throw badRequest('Validation failed', { slug: 'Could not derive a URL name from the product name; enter one' });
    if (await getProductBySlug(db, slug)) throw slugTaken();
    const actor = req.user!;
    try {
      const product = await withTransaction(db, async (tx) => {
        const created = await insertProduct(tx, {
          slug, name: body.name, summary: body.summary, description: body.description, platform: body.platform, kind: body.kind, category: body.category,
          version: body.version, publisher: body.publisher, pricing: body.pricing, priceMinor, currency: app.config.MARKETPLACE_CURRENCY,
          availability: body.availability ?? 'coming_soon', createdBy: actor.id, now: app.now(),
        });
        await audit(tx, { actorId: actor.id, action: 'marketplace.product.created', entityType: 'marketplace_product', entityId: created.id, data: { slug, platform: body.platform, kind: body.kind, pricing: body.pricing, priceMinor } });
        return created;
      });
      return reply.code(201).send(await view(product));
    } catch (e) {
      if (pgCode(e) === '23505') throw slugTaken();
      throw e;
    }
  });

  app.patch('/products/:id', async (req) => {
    const current = await load((req.params as { id: string }).id);
    const input = parse(updateProductSchema, req.body);
    const { pricing: newPricing, priceMinor: newPrice, ...rest } = input;

    // Pricing is validated as a pair on the final values, never field by field.
    const pricing = newPricing ?? current.pricing;
    const priceMinor = newPricing !== undefined || newPrice !== undefined ? resolvePricing(pricing, newPrice, current) : current.price_minor;
    const patch: ProductPatch = { ...rest, ...(pricing !== current.pricing ? { pricing } : {}), ...(priceMinor !== current.price_minor ? { priceMinor } : {}) };

    const COLUMN: Record<keyof ProductPatch, keyof ProductRow> = {
      name: 'name', summary: 'summary', description: 'description', platform: 'platform', kind: 'kind', category: 'category', version: 'version',
      publisher: 'publisher', pricing: 'pricing', priceMinor: 'price_minor', availability: 'availability',
    };
    const changed = (Object.keys(patch) as (keyof ProductPatch)[]).filter((k) => patch[k] !== current[COLUMN[k]]);
    if (changed.length === 0) return view(current);

    const actor = req.user!;
    const updated = await withTransaction(db, async (tx) => {
      const p = await updateProduct(tx, current.id, patch, actor.id, app.now());
      if (!p) throw notFound('Product not found');
      await audit(tx, {
        actorId: actor.id, action: 'marketplace.product.updated', entityType: 'marketplace_product', entityId: current.id,
        data: { changed, from: { pricing: current.pricing, priceMinor: current.price_minor, availability: current.availability }, to: { pricing: p.pricing, priceMinor: p.price_minor, availability: p.availability } },
      });
      return p;
    });
    return view(updated);
  });

  app.post('/products/:id/publish', async (req) => {
    const p = await load((req.params as { id: string }).id);
    if (p.status === 'published') throw conflict('This product is already published');
    // A listing without a preview is not ready for the public catalogue.
    if ((await listImages(db, p.id)).length === 0) throw badRequest('This product is not ready to publish', { images: 'Add at least one image before publishing' });
    const actor = req.user!;
    const published = await withTransaction(db, async (tx) => {
      const row = (await markPublished(tx, p.id, actor.id, app.now()))!;
      await audit(tx, { actorId: actor.id, action: 'marketplace.product.published', entityType: 'marketplace_product', entityId: p.id, data: { slug: p.slug, from: p.status } });
      return row;
    });
    return view(published);
  });

  app.post('/products/:id/archive', async (req) => {
    const p = await load((req.params as { id: string }).id);
    if (p.status === 'archived') throw conflict('This product is already archived');
    const actor = req.user!;
    const archived = await withTransaction(db, async (tx) => {
      const row = (await markArchived(tx, p.id, actor.id, app.now()))!;
      await audit(tx, { actorId: actor.id, action: 'marketplace.product.archived', entityType: 'marketplace_product', entityId: p.id, data: { slug: p.slug, from: p.status } });
      return row;
    });
    return view(archived);
  });

  // ---------------------------------------------------------------- images (same rules as signal images)
  app.post('/products/:id/images', { bodyLimit: UPLOAD_BODY_LIMIT }, async (req, reply) => {
    const p = await load((req.params as { id: string }).id);
    if (!req.isMultipart()) throw badRequest('Send images as multipart/form-data');
    const existing = (await listImages(db, p.id)).length;
    const saved: { key: string; imageId: string }[] = [];
    let position = existing;
    try {
      for await (const part of req.files()) {
        if (existing + saved.length >= MAX_IMAGES_PER_PRODUCT) throw badRequest(`A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`);
        const buf = await part.toBuffer(); // throws 413 when over the size limit
        const type = sniffImage(buf); // judged by the bytes, never by the file name or the declared type
        if (!type) throw badRequest('Only PNG, JPEG or WebP images are allowed');
        const key = await app.storage.put(buf);
        const row = await addImage(db, { productId: p.id, storageKey: key, contentType: type, size: buf.length, position: position++ }).catch(async (e) => {
          await app.storage.remove(key);
          throw e;
        });
        saved.push({ key, imageId: row.id });
      }
    } catch (err) {
      // All-or-nothing: a failed batch leaves no files and no rows behind.
      for (const { key, imageId } of saved) {
        await app.storage.remove(key);
        await deleteImage(db, imageId);
      }
      throw err;
    }
    if (saved.length === 0) throw badRequest('No image received');
    await audit(db, { actorId: req.user!.id, action: 'marketplace.product.images_added', entityType: 'marketplace_product', entityId: p.id, data: { count: saved.length } });
    return reply.code(201).send(await view((await updateProduct(db, p.id, {}, req.user!.id, app.now()))!));
  });

  const loadImage = async (req: FastifyRequest) => {
    const params = req.params as { id: string; imageId: string };
    const p = await load(params.id);
    const iid = idSchema.safeParse(params.imageId);
    const img = iid.success ? await getImage(db, p.id, iid.data) : undefined;
    if (!img) throw notFound('Image not found');
    return { p, img };
  };

  app.patch('/products/:id/images/:imageId', async (req) => {
    const { p, img } = await loadImage(req);
    const input = parse(imagePatchSchema, req.body);
    await withTransaction(db, async (tx) => {
      if (input.altText !== undefined) await setImageAlt(tx, img.id, input.altText);
      if (input.makeCover) await makeCover(tx, p.id, img.id);
      await audit(tx, { actorId: req.user!.id, action: 'marketplace.product.image_updated', entityType: 'marketplace_product', entityId: p.id, data: { imageId: img.id, altText: input.altText !== undefined, makeCover: !!input.makeCover } });
    });
    return view((await updateProduct(db, p.id, {}, req.user!.id, app.now()))!);
  });

  app.delete('/products/:id/images/:imageId', async (req, reply) => {
    const { p, img } = await loadImage(req);
    if (p.status === 'published' && (await listImages(db, p.id)).length <= 1) {
      throw new AppError(409, 'PRODUCT_NEEDS_IMAGE', 'A published product needs at least one image. Upload another first, or archive the product.');
    }
    await deleteImage(db, img.id);
    await app.storage.remove(img.storage_key);
    await audit(db, { actorId: req.user!.id, action: 'marketplace.product.image_removed', entityType: 'marketplace_product', entityId: p.id, data: { imageId: img.id } });
    await updateProduct(db, p.id, {}, req.user!.id, app.now());
    return reply.code(204).send();
  });
};
