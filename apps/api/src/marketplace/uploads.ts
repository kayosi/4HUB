import type { FastifyInstance, FastifyRequest } from 'fastify';
import { badRequest } from '../errors.js';
import { inspectProductFile, MAX_FILES_PER_PRODUCT } from './fileRules.js';
import { deleteFile, insertFile, type FileRow } from './purchaseRepo.js';

/** Biggest request body a file upload may use: every file at the size limit, plus a little for the multipart envelope. */
export const uploadBodyLimit = (app: FastifyInstance) =>
  Math.max(1, Math.floor(app.config.MARKETPLACE_FILE_MAX_MB * 1024 * 1024)) * MAX_FILES_PER_PRODUCT + 1024 * 1024;

/**
 * Receives, inspects and stores uploaded files for a product (versionId null) or one of its versions. Every file is judged by name AND
 * content (fileRules.ts) before anything is stored, and the whole batch is all-or-nothing: a failure leaves no rows and no stored bytes.
 * `existing` is how many files the target already has (the limit is per target).
 */
export async function receiveFiles(
  app: FastifyInstance, req: FastifyRequest, o: { productId: string; versionId: string | null; existing: number; actorId: string },
): Promise<FileRow[]> {
  if (!req.isMultipart()) throw badRequest('Send files as multipart/form-data');
  const maxBytes = Math.max(1, Math.floor(app.config.MARKETPLACE_FILE_MAX_MB * 1024 * 1024));
  const saved: { key: string; row: FileRow }[] = [];
  try {
    for await (const part of req.files({ limits: { fileSize: maxBytes } })) {
      if (o.existing + saved.length >= MAX_FILES_PER_PRODUCT) throw badRequest(`At most ${MAX_FILES_PER_PRODUCT} files can be attached here`);
      const buf = await part.toBuffer(); // throws 413 when over the size limit
      const info = inspectProductFile(part.filename, buf); // throws 400 with the reason
      const key = await app.storage.put(buf);
      try {
        const row = await insertFile(app.db, { productId: o.productId, versionId: o.versionId, storageKey: key, fileName: info.fileName, extension: info.extension, size: info.size, sha256: info.sha256, createdBy: o.actorId, now: app.now() });
        saved.push({ key, row });
      } catch (e) { await app.storage.remove(key); throw e; }
    }
    if (saved.length === 0) throw badRequest('No file received');
  } catch (err) {
    for (const f of saved) { await app.storage.remove(f.key); await deleteFile(app.db, f.row.id); }
    throw err;
  }
  return saved.map((s) => s.row);
}
