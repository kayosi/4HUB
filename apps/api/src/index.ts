import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadConfig } from './config.js';
import { createPool } from './db/index.js';
import { buildApp } from './app.js';
import { pendingMigrations } from './db/migrate.js';
import { LocalDiskStorage } from './storage/index.js';
import { startSweeper } from './notifications/sweeper.js';

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.env') });

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const config = loadConfig();
if (!isAbsolute(config.UPLOAD_DIR)) config.UPLOAD_DIR = resolve(root, config.UPLOAD_DIR);
if (config.WEB_DIST_DIR && !isAbsolute(config.WEB_DIST_DIR)) config.WEB_DIST_DIR = resolve(root, config.WEB_DIST_DIR);
const db = createPool(config.DATABASE_URL);
const app = await buildApp({ config, db });

const stopSweeper = startSweeper(app.notifications, config.NOTIFICATION_SWEEP_MS, app.log);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  stopSweeper();
  await app.close();
  await db.end();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

// Say at start-up what would otherwise only show up as a failed request later.
try {
  const storage = new LocalDiskStorage(config.UPLOAD_DIR);
  await storage.remove(await storage.put(Buffer.from('check')));
} catch (err) {
  app.log.error({ err, uploadDir: config.UPLOAD_DIR }, 'UPLOAD_DIR is not writable: signals cannot be published and uploads will fail');
}
try {
  const pending = await pendingMigrations(db);
  if (pending.length) app.log.error({ pending }, 'Database migrations are pending: run "npm run migrate"');
} catch (err) {
  app.log.error({ err }, 'Could not check the database at start-up');
}

await app.listen({ port: config.PORT, host: config.HOST });
