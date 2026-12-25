/**
 * Turns infrastructure failures into errors a person can act on. The technical detail stays in the server log, under the request id the person
 * is given; nothing from the original error (paths, SQL, driver messages) is ever sent to the browser.
 */
export interface Mapped { status: number; code: string; message: string }

const STORAGE = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EDQUOT', 'ENOTDIR', 'ENOENT', 'EMFILE', 'EIO']);
const NETWORK = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN']);
const DB_DOWN: Mapped = { status: 503, code: 'DATABASE_UNAVAILABLE', message: 'We could not reach the database just now. Please try again shortly.' };

export function mapInfrastructureError(err: unknown): Mapped | null {
  const e = err as { code?: unknown; syscall?: unknown; message?: unknown };
  const code = typeof e?.code === 'string' ? e.code : '';
  if (NETWORK.has(code)) return DB_DOWN;
  if (typeof e?.syscall === 'string' && STORAGE.has(code))
    return { status: 503, code: 'STORAGE_UNAVAILABLE', message: 'The server could not access its file storage, so nothing was saved. An administrator needs to check the upload folder.' };
  // PostgreSQL SQLSTATE values.
  if (code === '42P01' || code === '42703') return { status: 503, code: 'DATABASE_SCHEMA_OUTDATED', message: 'The server’s database needs an update before this can work. An administrator needs to run the database migrations.' };
  if (code.startsWith('08') || code.startsWith('57P') || code === '53300' || code === '28P01' || code === '3D000') return DB_DOWN;
  if (code === '23505') return { status: 409, code: 'DUPLICATE', message: 'This has already been saved. Reload the page to see it.' };
  if (code === '22003') return { status: 400, code: 'BAD_REQUEST', message: 'One of the numbers is too large to save.' };
  if (code === '22021') return { status: 400, code: 'BAD_REQUEST', message: 'The text contains a character that cannot be saved. Remove it and try again.' };
  if (/timeout exceeded when trying to connect|Connection terminated/i.test(String(e?.message ?? ''))) return DB_DOWN;
  return null;
}
