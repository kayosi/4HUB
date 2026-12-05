import type { FastifyPluginAsync } from 'fastify';
import { requireRole } from '../plugins/auth.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { audit } from '../billing/repo.js';
import { getProductById } from '../marketplace/repo.js';
import { idSchema } from '../marketplace/schemas.js';
import type { ProductRow } from '../marketplace/model.js';
import * as repo from '../marketplace/purchaseRepo.js';
import { inspectProductFile, MAX_FILES_PER_PRODUCT } from '../marketplace/fileRules.js';
import { serializeAdminFile } from '../marketplace/purchaseSerialize.js';

/** Product files for buyers. Administrators only (enforced here, on the server). Files live in private storage and have no public URL. */
const marketplaceFileRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));
  const uploadBytes = Math.max(1, Math.floor(app.config.MARKETPLACE_FILE_MAX_MB * 1024 * 1024));

  const load = async (id: unknown): Promise<ProductRow> => {
    const parsed = idSchema.safeParse(id);
    const p = parsed.success ? await getProductById(db, parsed.data) : undefined;
    if (!p) throw notFound('Product not found');
    return p;
  };
  const listing = async (p: ProductRow) => ({ files: (await repo.listFiles(db, p.id)).map(serializeAdminFile), limits: { maxFiles: MAX_FILES_PER_PRODUCT, maxMb: app.config.MARKETPLACE_FILE_MAX_MB } });

  app.get('/products/:id/files', async (req) => listing(await load((req.params as { id: string }).id)));

  app.post('/products/:id/files', { bodyLimit: uploadBytes * MAX_FILES_PER_PRODUCT + 1024 * 1024 }, async (req, reply) => {
    const p = await load((req.params as { id: string }).id);
    if (!req.isMultipart()) throw badRequest('Send files as multipart/form-data');
    const existing = (await repo.listFiles(db, p.id)).length;
    const saved: { key: string; id: string }[] = [];
    const actor = req.user!;
    try {
      for await (const part of req.files({ limits: { fileSize: uploadBytes } })) {
        if (existing + saved.length >= MAX_FILES_PER_PRODUCT) throw badRequest(`A product can have at most ${MAX_FILES_PER_PRODUCT} files`);
        const buf = await part.toBuffer(); // throws 413 when over the size limit
        const info = inspectProductFile(part.filename, buf); // judged by name AND bytes; throws 400 with the reason
        const key = await app.storage.put(buf);
        const row = await repo.insertFile(db, { productId: p.id, storageKey: key, fileName: info.fileName, extension: info.extension, size: info.size, sha256: info.sha256, createdBy: actor.id, now: app.now() }).catch(async (e) => {
          await app.storage.remove(key);
          throw e;
        });
        saved.push({ key, id: row.id });
      }
    } catch (err) {
      // All-or-nothing: a failed batch leaves no files and no rows behind.
      for (const f of saved) { await app.storage.remove(f.key); await repo.deleteFile(db, f.id); }
      throw err;
    }
    if (saved.length === 0) throw badRequest('No file received');
    await audit(db, { actorId: actor.id, action: 'marketplace.product.files_added', entityType: 'marketplace_product', entityId: p.id, data: { count: saved.length } });
    return reply.code(201).send(await listing(p));
  });

  app.delete('/products/:id/files/:fileId', async (req, reply) => {
    const { id, fileId } = req.params as { id: string; fileId: string };
    const p = await load(id);
    const fid = idSchema.safeParse(fileId);
    const file = fid.success ? await repo.getFile(db, p.id, fid.data) : undefined;
    if (!file) throw notFound('File not found');
    await repo.deleteFile(db, file.id);
    await app.storage.remove(file.storage_key);
    await audit(db, { actorId: req.user!.id, action: 'marketplace.product.file_removed', entityType: 'marketplace_product', entityId: p.id, data: { fileId: file.id, fileName: file.file_name } });
    return reply.code(204).send();
  });

  // Lets an administrator check what buyers will receive. Audited, because it hands out the protected file.
  app.get('/products/:id/files/:fileId/download', async (req, reply) => {
    const { id, fileId } = req.params as { id: string; fileId: string };
    const p = await load(id);
    const fid = idSchema.safeParse(fileId);
    const file = fid.success ? await repo.getFile(db, p.id, fid.data) : undefined;
    if (!file) throw notFound('File not found');
    let data: Buffer;
    try { data = await app.storage.get(file.storage_key); } catch (err) {
      req.log.error({ err, productId: p.id, fileId: file.id }, 'protected file missing from storage');
      throw new AppError(404, 'FILE_UNAVAILABLE', 'This file is missing from storage');
    }
    await audit(db, { actorId: req.user!.id, action: 'marketplace.file.admin_download', entityType: 'marketplace_product', entityId: p.id, data: { fileId: file.id } });
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${file.file_name}"`)
      .header('Content-Length', data.length)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });
};
export default marketplaceFileRoutes;
