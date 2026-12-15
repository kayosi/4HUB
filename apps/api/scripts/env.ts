import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.env') });

/**
 * Maintenance scripts (migrate, seed-admin) need only the database address, not the whole server configuration, so they run anywhere
 * (a deploy hook, a CI job, a laptop) with just DATABASE_URL set.
 */
export function databaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }
  return url;
}
