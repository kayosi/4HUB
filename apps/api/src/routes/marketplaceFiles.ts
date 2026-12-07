import type { FastifyPluginAsync } from 'fastify';
import { requireRole } from '../plugins/auth.js';
import { AppError, notFound } from '../errors.js';
import { audit } from '../billing/repo.js';
import { getProductById } from '../marketplace/repo.js';
import { idSchema } from '../marketplace/schemas.js';
import type { ProductRow } from '../marketplace/model.js';
import * as repo from '../marketplace/purchaseRepo.js';
import { MAX_FILES_PER_PRODUCT } from '../marketplace/fileRules.js';
import { receiveFiles, uploadBodyLimit } from '../marketplace/uploads.js';
import { serializeAdminFile } from '../marketplace/purchaseSerialize.js';

/** Product files for buyers. Administrators only (enforced here, on the server). Files live in private storage and have no public URL. */
const marketplaceFileRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));

  const load = async (id: unknown): Promise<ProductRow> => {
    const parsed = idSchema.safeParse(id);
    const p = parsed.success ? await getProductById(db, parsed.data) : undefined;
    if (!p) throw notFound('Product not found');
    return p;
  };
  const listing = async (p: ProductRow) => ({ files: (await repo.listFiles(db, p.id)).map(serializeAdminFile), limits: { maxFiles: MAX_FILES_PER_PRODUCT, maxMb: app.config.MARKETPLACE_FILE_MAX_MB } });

  app.get('/products/:id/files', async (req) => listing(await load((req.params as { id: string }).id)));

  app.post('/products/:id/files', { bodyLimit: uploadBodyLimit(app) }, async (req, reply) => {
    const p = await load((req.params as { id: string }).id);
    const actor = req.user!;
    const saved = await receiveFiles(app, req, { productId: p.id, versionId: null, existing: (await repo.listFiles(db, p.id)).length, actorId: actor.id });
    await audit(db, { actorId: actor.id, action: 'marketplace.product.files_added', entityType: 'marketplace_product', entityId: p.id, data: { count: saved.length } });
    return reply.code(201).send(await listing(p));
  });

  app.delete('/products/:id/files/:fileId', async (req, reply) => {
    const { id, fileId } = req.params as { id: string; fileId: string };
    const p = await load(id);
    const fid = idSchema.safeParse(fileId);
    const file = fid.success ? await repo.getFile(db, p.id, fid.data) : undefined;
    if (!file || file.version_id) throw notFound('File not found'); // a release's files are managed with the release, never from here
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
