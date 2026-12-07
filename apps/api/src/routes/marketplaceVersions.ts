import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireRole } from '../plugins/auth.js';
import { notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { audit } from '../billing/repo.js';
import { text } from '../moderation/schemas.js';
import { getProductById, getProductBySlug } from '../marketplace/repo.js';
import { idSchema, slugSchema, versionSchema } from '../marketplace/schemas.js';
import * as files from '../marketplace/purchaseRepo.js';
import * as repo from '../marketplace/versionRepo.js';
import type { VersionRow } from '../marketplace/versionRepo.js';
import { serializeAdminVersion, serializeOwnerVersion, serializePublicVersion } from '../marketplace/versionSerialize.js';
import { receiveFiles, uploadBodyLimit } from '../marketplace/uploads.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-03-01').transform((s) => new Date(`${s}T00:00:00.000Z`))
  .refine((d) => !Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 2000, 'Enter a valid date');
const fields = { version: versionSchema, releaseDate: date, releaseNotes: text(0, 5000, true), platformNotes: text(0, 200) };
const createSchema = z.strictObject({ version: fields.version, releaseDate: fields.releaseDate, releaseNotes: fields.releaseNotes.default(''), platformNotes: fields.platformNotes.default('') });
const patchSchema = z.strictObject({ version: fields.version.optional(), releaseDate: fields.releaseDate.optional(), releaseNotes: fields.releaseNotes.optional(), platformNotes: fields.platformNotes.optional() })
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'Nothing to change');
const noteSchema = z.strictObject({ note: text(3, 300) });

/** Release history for buyers and visitors. Release notes are public; files appear only for people who own the product. */
export const memberVersionRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.get('/products/:slug/versions', async (req) => {
    const s = slugSchema.safeParse((req.params as { slug: string }).slug);
    const product = s.success ? await getProductBySlug(db, s.data) : undefined;
    if (!product) throw notFound('Product not found');
    const user = req.user;
    const owned = user ? !!(await files.findEntitlement(db, user.id, product.id)) : false;
    if (product.status !== 'published' && !owned && user?.role !== 'admin') throw notFound('Product not found');
    const published = await repo.listVersions(db, product.id, ['published']);
    const latestId = published[0]?.id;
    // Withdrawn releases stay in the history for people who may have used them; everyone else only sees what is currently available.
    const shown = owned ? await repo.listVersions(db, product.id, ['published', 'withdrawn']) : published;
    const fileMap = owned ? await files.listFilesForVersions(db, shown.map((v) => v.id)) : new Map();
    return {
      owned,
      versions: shown.map((v) => (owned ? serializeOwnerVersion(v, v.id === latestId, fileMap.get(v.id) ?? []) : serializePublicVersion(v, v.id === latestId))),
    };
  });
};

/** Version management. Administrators only, enforced on the server. */
export const adminVersionRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));
  const uuid = (v: unknown) => { const r = idSchema.safeParse(v); if (!r.success) throw notFound('Not found'); return r.data; };

  const view = async (v: VersionRow) => {
    const latest = (await repo.listVersions(db, v.product_id, ['published']))[0];
    return serializeAdminVersion(v, latest?.id === v.id, await files.listVersionFiles(db, v.id));
  };
  const limits = () => ({ maxMb: app.config.MARKETPLACE_FILE_MAX_MB });

  app.get('/products/:id/versions', async (req) => {
    const p = await getProductById(db, uuid((req.params as { id: string }).id));
    if (!p) throw notFound('Product not found');
    const all = await repo.listVersions(db, p.id);
    const latestId = all.find((v) => v.status === 'published')?.id;
    const fileMap = await files.listFilesForVersions(db, all.map((v) => v.id));
    return { versions: all.map((v) => serializeAdminVersion(v, v.id === latestId, fileMap.get(v.id) ?? [])), limits: limits() };
  });

  app.post('/products/:id/versions', async (req, reply) => {
    const body = parse(createSchema, req.body);
    const v = await app.versions.create(req.user!.id, uuid((req.params as { id: string }).id), body);
    return reply.code(201).send({ version: await view(v) });
  });

  app.patch('/versions/:versionId', async (req) => {
    const patch = parse(patchSchema, req.body);
    const v = await app.versions.update(req.user!.id, uuid((req.params as { versionId: string }).versionId), {
      ...(patch.version !== undefined ? { version: patch.version } : {}), ...(patch.releaseDate !== undefined ? { releaseDate: patch.releaseDate } : {}),
      ...(patch.releaseNotes !== undefined ? { releaseNotes: patch.releaseNotes } : {}), ...(patch.platformNotes !== undefined ? { platformNotes: patch.platformNotes } : {}),
    });
    return { version: await view(v) };
  });

  app.post('/versions/:versionId/publish', async (req) => ({ version: await view(await app.versions.publish(req.user!.id, uuid((req.params as { versionId: string }).versionId))) }));
  app.post('/versions/:versionId/withdraw', async (req) => {
    const { note } = parse(noteSchema, req.body);
    return { version: await view(await app.versions.withdraw(req.user!.id, uuid((req.params as { versionId: string }).versionId), note)) };
  });

  app.delete('/versions/:versionId', async (req, reply) => {
    const id = uuid((req.params as { versionId: string }).versionId);
    const stored = await files.listVersionFiles(db, id);
    await app.versions.remove(req.user!.id, id); // refuses anything but a draft; its file rows go with it
    for (const f of stored) await app.storage.remove(f.storage_key);
    return reply.code(204).send();
  });

  app.post('/versions/:versionId/files', { bodyLimit: uploadBodyLimit(app) }, async (req, reply) => {
    const v = await app.versions.requireDraft(uuid((req.params as { versionId: string }).versionId));
    const saved = await receiveFiles(app, req, { productId: v.product_id, versionId: v.id, existing: (await files.listVersionFiles(db, v.id)).length, actorId: req.user!.id });
    await audit(db, { actorId: req.user!.id, action: 'marketplace.version.file_added', entityType: 'marketplace_version', entityId: v.id, data: { count: saved.length, productId: v.product_id } });
    return reply.code(201).send({ version: await view(v) });
  });

  app.delete('/versions/:versionId/files/:fileId', async (req, reply) => {
    const { versionId, fileId } = req.params as { versionId: string; fileId: string };
    const v = await app.versions.requireDraft(uuid(versionId));
    const file = await files.getFile(db, v.product_id, uuid(fileId));
    if (!file || file.version_id !== v.id) throw notFound('File not found'); // must belong to THIS version
    await files.deleteFile(db, file.id);
    await app.storage.remove(file.storage_key);
    await audit(db, { actorId: req.user!.id, action: 'marketplace.version.file_removed', entityType: 'marketplace_version', entityId: v.id, data: { fileId: file.id, fileName: file.file_name } });
    return reply.code(204).send();
  });
};
