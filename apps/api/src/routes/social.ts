import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { audit } from '../billing/repo.js';
import { requireRole } from '../plugins/auth.js';
import { notFound } from '../errors.js';
import { parse } from '../lib/validate.js';

/** Each platform only accepts addresses on its own domains, so a link can never lead somewhere it does not claim to. */
export const PLATFORMS = {
  whatsapp: ['whatsapp.com', 'wa.me'], telegram: ['t.me', 'telegram.me'], youtube: ['youtube.com', 'youtu.be'],
  instagram: ['instagram.com'], x: ['x.com', 'twitter.com'], tiktok: ['tiktok.com'], facebook: ['facebook.com', 'fb.com'],
} as const;
type Platform = keyof typeof PLATFORMS;

export function allowedUrl(platform: Platform, value: string): boolean {
  let u: URL;
  try { u = new URL(value); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && PLATFORMS[platform].some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
}

const bodySchema = z.strictObject({
  url: z.string().trim().max(300),
  handle: z.string().trim().max(60).default(''),
  description: z.string().trim().max(120).default(''),
});
interface Row { platform: Platform; url: string; handle: string; description: string }
const ORDER = Object.keys(PLATFORMS);
const listLinks = async (db: Pick<Db, 'query'>) => (await db.query<Row>('select platform, url, handle, description from social_links')).rows
  .sort((a, b) => ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform));

export const socialRoutes: FastifyPluginAsync = async (app) => {
  app.get('/social-links', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=60');
    return { links: await listLinks(app.db) };
  });
};

export const adminSocialRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireRole('admin'));
  app.get('/social-links', async () => ({ links: await listLinks(app.db) }));
  /** Saves one platform; an empty address removes it from the site. */
  app.put('/social-links/:platform', async (req) => {
    const platform = (req.params as { platform: string }).platform as Platform;
    if (!Object.hasOwn(PLATFORMS, platform)) throw notFound('Unknown platform');
    const b = parse(bodySchema.refine((v) => v.url === '' || allowedUrl(platform, v.url), { path: ['url'], message: `Use an https:// address on ${PLATFORMS[platform].join(' or ')}` }), req.body);
    if (b.url === '') await app.db.query('delete from social_links where platform = $1', [platform]);
    else {
      await app.db.query(`insert into social_links (platform, url, handle, description) values ($1,$2,$3,$4)
        on conflict (platform) do update set url = $2, handle = $3, description = $4, updated_at = now()`, [platform, b.url, b.handle, b.description]);
    }
    await audit(app.db, { actorId: req.user!.id, action: b.url ? 'social_link.saved' : 'social_link.removed', entityType: 'social_link', data: { platform } });
    return { ok: true };
  });
};
