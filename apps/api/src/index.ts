import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { loadConfig } from './config.js';
import { createPool } from './db/index.js';
import { buildApp } from './app.js';
import { migrate } from './db/migrate.js';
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
// Bring the database up to date before serving. Hosts without a pre-deploy step would otherwise run new code on old tables.
// Each file runs in its own transaction; if one fails the process stops, so the host keeps the previous version running.
try {
  const applied = await migrate(db);
  if (applied.length) app.log.info({ applied }, 'Database migrations applied');
} catch (err) {
  app.log.fatal({ err }, 'Database migration failed');
  process.exit(1);
}

await app.listen({ port: config.PORT, host: config.HOST });
