import { randomUUID } from 'node:crypto';
import type { Db } from './index.js';
import type { Role } from '../auth/roles.js';

export type TradingExperience = 'beginner' | 'intermediate' | 'advanced' | 'professional';
export interface NotificationPrefs {
  newSignals: boolean;
  signalUpdates: boolean;
  announcements: boolean;
}
export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  created_at: Date;
  country: string | null;
  trading_experience: TradingExperience | null;
  preferred_assets: string[];
  notification_prefs: NotificationPrefs;
}
export interface UserWithHash extends UserRow {
  password_hash: string;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { newSignals: true, signalUpdates: true, announcements: false };

const cols = 'id, email, display_name, role, created_at, country, trading_experience, preferred_assets, notification_prefs';
type Q = Pick<Db, 'query'>;

export async function createUser(
  db: Q,
  input: { email: string; passwordHash: string; displayName: string; role?: Role },
): Promise<UserRow> {
  const { rows } = await db.query<UserRow>(
    `insert into users (id, email, password_hash, display_name, role, preferred_assets, notification_prefs)
     values ($1,$2,$3,$4,$5,$6,$7) returning ${cols}`,
    [randomUUID(), input.email, input.passwordHash, input.displayName, input.role ?? 'free', '[]', JSON.stringify(DEFAULT_NOTIFICATION_PREFS)],
  );
  return rows[0]!;
}

export async function findUserByEmail(db: Q, email: string): Promise<UserWithHash | undefined> {
  const { rows } = await db.query<UserWithHash>(`select ${cols}, password_hash from users where email = $1`, [email]);
  return rows[0];
}

export interface ProfilePatch {
  displayName?: string;
  country?: string | null;
  tradingExperience?: TradingExperience | null;
  preferredAssets?: string[];
  notificationPrefs?: NotificationPrefs;
}

/** Updates only the provided profile fields (column names are fixed here, never user-supplied). */
export async function updateProfile(db: Q, id: string, patch: ProfilePatch): Promise<UserRow | undefined> {
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const add = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  if (patch.displayName !== undefined) add('display_name', patch.displayName);
  if (patch.country !== undefined) add('country', patch.country);
  if (patch.tradingExperience !== undefined) add('trading_experience', patch.tradingExperience);
  if (patch.preferredAssets !== undefined) add('preferred_assets', JSON.stringify(patch.preferredAssets));
  if (patch.notificationPrefs !== undefined) add('notification_prefs', JSON.stringify(patch.notificationPrefs));
  if (sets.length === 0) return findUserById(db, id);
  const { rows } = await db.query<UserRow>(
    `update users set ${sets.join(', ')}, updated_at = now() where id = $1 returning ${cols}`,
    vals,
  );
  return rows[0];
}

export async function findUserById(db: Q, id: string): Promise<UserWithHash | undefined> {
  const { rows } = await db.query<UserWithHash>(`select ${cols}, password_hash from users where id = $1`, [id]);
  return rows[0];
}

export async function updateRole(db: Q, id: string, role: Role): Promise<UserRow | undefined> {
  const { rows } = await db.query<UserRow>(`update users set role = $2, updated_at = now() where id = $1 returning ${cols}`, [
    id,
    role,
  ]);
  return rows[0];
}

export async function deleteOtherSessions(db: Q, userId: string, keepTokenHash: string | null): Promise<void> {
  await db.query('delete from sessions where user_id = $1 and token_hash <> $2', [userId, keepTokenHash ?? '']);
}

export async function updatePassword(db: Q, id: string, passwordHash: string): Promise<void> {
  await db.query('update users set password_hash = $2, updated_at = now() where id = $1', [id, passwordHash]);
}

export async function listUsers(db: Q, limit: number, offset: number): Promise<UserRow[]> {
  const { rows } = await db.query<UserRow>(`select ${cols} from users order by created_at desc limit $1 offset $2`, [
    limit,
    offset,
  ]);
  return rows;
}

export interface UserSearch { q: string[]; role?: Role; restriction?: 'suspended' | 'muted'; now: Date }
/** Admin user search. Terms are literal (already stripped of wildcards by the caller); every value is a bound parameter. */
export async function searchUsers(db: Q, f: UserSearch, limit: number, offset: number): Promise<{ rows: UserRow[]; total: number }> {
  const clauses: string[] = []; const params: unknown[] = [];
  for (const t of f.q) { params.push(`%${t}%`); clauses.push(`(lower(email) like $${params.length} or lower(display_name) like $${params.length})`); }
  if (f.role) { params.push(f.role); clauses.push(`role = $${params.length}`); }
  if (f.restriction) {
    params.push(f.restriction, f.now);
    clauses.push(`id in (select user_id from user_restrictions where type = $${params.length - 1} and lifted_at is null and (expires_at is null or expires_at > $${params.length}))`);
  }
  const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
  const total = Number((await db.query<{ n: string | number }>(`select count(*) as n from users ${where}`, params)).rows[0]?.n ?? 0);
  const { rows } = await db.query<UserRow>(`select ${cols} from users ${where} order by created_at desc, id desc limit $${params.length + 1} offset $${params.length + 2}`, [...params, limit, offset]);
  return { rows, total };
}

export async function countUsersByRole(db: Q): Promise<Record<string, number>> {
  const { rows } = await db.query<{ role: string; n: string | number }>(
    'select role, count(*) as n from users group by role',
  );
  return Object.fromEntries(rows.map((r) => [r.role, Number(r.n)]));
}

export async function createSession(db: Q, tokenHash: string, userId: string, expiresAt: Date): Promise<void> {
  await db.query('insert into sessions (token_hash, user_id, expires_at) values ($1,$2,$3)', [
    tokenHash,
    userId,
    expiresAt,
  ]);
}

export async function findUserBySession(db: Q, tokenHash: string): Promise<UserRow | undefined> {
  const { rows } = await db.query<UserRow>(
    `select u.id, u.email, u.display_name, u.role, u.created_at, u.country, u.trading_experience,
            u.preferred_assets, u.notification_prefs
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [tokenHash],
  );
  return rows[0];
}

export async function deleteSession(db: Q, tokenHash: string): Promise<void> {
  await db.query('delete from sessions where token_hash = $1', [tokenHash]);
}

export async function deleteUserSessions(db: Q, userId: string): Promise<void> {
  await db.query('delete from sessions where user_id = $1', [userId]);
}

export async function createResetToken(db: Q, tokenHash: string, userId: string, expiresAt: Date): Promise<void> {
  await db.query('insert into password_reset_tokens (token_hash, user_id, expires_at) values ($1,$2,$3)', [
    tokenHash,
    userId,
    expiresAt,
  ]);
}

/** Atomically claims an unused, unexpired token. Returns the user id or undefined. */
/** Links still usable for this account, used to stop someone flooding another person's inbox. */
export async function countLiveResetTokens(db: Q, userId: string, now: Date): Promise<number> {
  const r = await db.query('select token_hash from password_reset_tokens where user_id = $1 and used_at is null and expires_at > $2', [userId, now]);
  return r.rows.length;
}

export async function consumeResetToken(db: Q, tokenHash: string): Promise<string | undefined> {
  const { rows } = await db.query<{ user_id: string }>(
    `update password_reset_tokens set used_at = now()
      where token_hash = $1 and used_at is null and expires_at > now() returning user_id`,
    [tokenHash],
  );
  return rows[0]?.user_id;
}

/**
 * Burns every still-unused reset token of a user. Called once a reset succeeds or the password changes by any other route, so a
 * link that was emailed earlier (and may sit in an old inbox, a forwarded message or a leaked backup) cannot be used afterwards.
 */
export async function invalidateResetTokens(db: Q, userId: string): Promise<void> {
  await db.query('update password_reset_tokens set used_at = now() where user_id = $1 and used_at is null', [userId]);
}
