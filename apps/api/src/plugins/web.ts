import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import fastifyStatic from '@fastify/static';

/**
 * Serves the built web app (`apps/web/dist`) from the API, so one service answers on one origin: the browser app calls a relative `/api`,
 * cookies stay first-party and the CSRF origin check matches. Opt-in: only registered when WEB_DIST_DIR is set.
 *
 * It MUST be registered before the rate limiter, the CSRF hook and the session plugin (see app.ts), and it lives in its own encapsulated
 * context so none of them apply here:
 *  - page assets are not API calls: no session lookup (three database queries per file), no share of the 300/min API rate limit;
 *  - a suspended member must still receive the app (which shows the suspension screen), not a JSON 403.
 * Everything under /api that is not a real route still gets the JSON 404 (it falls to the wildcard below and is answered there).
 */
const webPlugin: FastifyPluginAsync<{ root: string }> = async (app, { root }) => {
  if (!existsSync(join(root, 'index.html'))) throw new Error(`WEB_DIST_DIR (${root}) has no index.html: run "npm run build" first`);

  await app.register(fastifyStatic, {
    root,
    wildcard: false, // each built file gets its own route; nothing outside the folder can ever be reached
    index: false,
    // Built files carry a content hash in their name and never change; everything else (index.html, favicon) must be re-checked.
    setHeaders(res, path) {
      res.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  // Client-side routes (/signals/abc, /reset-password?token=...) all get the app shell. Missing files and unknown API paths do NOT:
  // answering them with HTML would hide a missing script or a wrong URL behind a confusing parse error.
  app.get('/*', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (path.startsWith('/api/') || path === '/api' || /\.[A-Za-z0-9]+$/.test(path))
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
    return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').sendFile('index.html');
  });
};

export default webPlugin;
