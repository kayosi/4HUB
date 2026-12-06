import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireRole } from '../plugins/auth.js';
import { notFound } from '../errors.js';
import { parse } from '../lib/validate.js';
import { idSchema, slugSchema } from '../marketplace/schemas.js';
import { getLicenseView, listLicensesAdmin, listLicensesForUser } from '../marketplace/licenseRepo.js';
import { serializeAdminLicense, serializeMemberLicense } from '../marketplace/licenseSerialize.js';

const validateSchema = z.object({ licenseKey: z.string().min(1).max(64), productSlug: slugSchema }).strict();
const noteSchema = z.object({ note: z.string().trim().min(3, 'Give a short reason').max(300) }).strict();
const listSchema = z.object({
  status: z.enum(['active', 'expired', 'suspended', 'revoked']).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * Public licence validation, for bots to call. No session: possession of the key is the credential. It discloses nothing but whether the key
 * may run the named product, and answers identically for unknown keys, malformed keys and keys that belong to another product.
 */
const licenseRoutes: FastifyPluginAsync = async (app) => {
  app.post('/validate', { config: { rateLimit: { max: app.config.LICENSE_VALIDATIONS_PER_MINUTE, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(validateSchema, req.body);
    const r = await app.licenses.validate(body.licenseKey, body.productSlug);
    reply.header('Cache-Control', 'no-store');
    if (r.status === 'invalid') return { valid: false, status: 'invalid' };
    return { valid: r.valid, status: r.status, product: r.product, expiresAt: r.expiresAt, checkedAt: app.now() };
  });
};
export default licenseRoutes;

/** A member's own licences. Always scoped to the session user; there is no way to ask for someone else's. */
export const memberLicenseRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.get('/licenses', { preHandler: requireAuth }, async (req) => {
    await app.licenses.ensureForUser(req.user!.id); // covers purchases made before licensing existed
    const rows = await listLicensesForUser(db, req.user!.id);
    const now = app.now();
    return { licenses: rows.map((l) => serializeMemberLicense(l, now)) };
  });

  app.get('/licenses/:id', { preHandler: requireAuth }, async (req) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    const l = id.success ? await getLicenseView(db, id.data) : undefined;
    if (!l || l.user_id !== req.user!.id) throw notFound('Licence not found'); // other members' licences look nonexistent
    return { license: serializeMemberLicense(l, app.now()) };
  });
};

/** Licence management. Administrators only, enforced here on the server. */
export const adminLicenseRoutes: FastifyPluginAsync = async (app) => {
  const db = app.db;
  app.addHook('preHandler', requireRole('admin'));
  const idOf = (req: { params: unknown }) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) throw notFound('Licence not found');
    return id.data;
  };

  app.get('/licenses', async (req) => {
    const q = parse(listSchema, req.query);
    const now = app.now();
    const { rows, total } = await listLicensesAdmin(db, { status: q.status, q: q.q }, now, q.limit, q.offset);
    return { licenses: rows.map((l) => serializeAdminLicense(l, now)), total, limit: q.limit, offset: q.offset, hasMore: q.offset + rows.length < total };
  });

  const act = (name: 'suspend' | 'reactivate' | 'revoke') =>
    app.post(`/licenses/:id/${name}`, async (req) => {
      const { note } = parse(noteSchema, req.body);
      const l = await app.licenses[name](req.user!.id, idOf(req), note);
      return { license: serializeAdminLicense(l, app.now()) };
    });
  act('suspend'); act('reactivate'); act('revoke');
};
