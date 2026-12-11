import type { Db } from '../db/index.js';
import { countUsersByRole } from '../db/repos.js';
import { subscriberCounts } from '../billing/stats.js';
import { bucketed, fill } from './series.js';
import type { Range } from './range.js';

const n = (v: unknown) => Number(v ?? 0);

/** Durable records of a person doing something. Logins are NOT here: sessions are deleted on logout, so they cannot give a reliable count. */
const ACTIVITY: { table: string; user: string; time: string }[] = [
  { table: 'room_messages', user: 'author_id', time: 'created_at' },
  { table: 'signal_views', user: 'user_id', time: 'created_at' },
  { table: 'signal_comments', user: 'user_id', time: 'created_at' },
  { table: 'signal_reactions', user: 'user_id', time: 'created_at' },
  { table: 'signal_bookmarks', user: 'user_id', time: 'created_at' },
  { table: 'marketplace_purchases', user: 'user_id', time: 'created_at' },
  { table: 'marketplace_downloads', user: 'user_id', time: 'created_at' },
  { table: 'marketplace_reviews', user: 'user_id', time: 'created_at' },
  { table: 'message_reports', user: 'reporter_id', time: 'created_at' },
];
export const ACTIVITY_SOURCES = ACTIVITY.map((a) => a.table);
const WINDOWS = [1, 7, 30] as const;

export async function activeUsers(db: Pick<Db, 'query'>, asOf: Date, days: number): Promise<number> {
  const since = new Date(asOf.getTime() - days * 86_400_000);
  const union = ACTIVITY.map((a) => `select ${a.user} as u from ${a.table} where ${a.time} >= $1 and ${a.time} < $2`).join(' union ');
  return n((await db.query<{ c: string }>(`select count(*) as c from (${union}) active_people`, [since, asOf])).rows[0]?.c);
}

export async function usersReport(db: Db, now: Date, graceDays: number, range: Range) {
  const total = n((await db.query<{ c: string }>('select count(*) as c from users')).rows[0]?.c);
  const regs = await bucketed(db, range, { source: 'users u', time: 'u.created_at', measures: { n: 'count(*)' } });
  const registrations = fill(range, regs, ['n'] as const).map((p) => ({ bucket: p.bucket, start: p.start, end: p.end, newUsers: p.n }));
  const asOf = new Date(Math.min(now.getTime(), range.toExclusive.getTime()));
  const active = [];
  for (const w of WINDOWS) {
    const count = await activeUsers(db, asOf, w);
    active.push({ windowDays: w, users: count, shareOfRegistered: total > 0 ? count / total : null });
  }
  const members = await subscriberCounts(db, now, graceDays);
  const roles = await countUsersByRole(db);
  return {
    total,
    newUsers: registrations.reduce((s, p) => s + p.newUsers, 0),
    registrations,
    roles: ['free', 'moderator', 'admin'].map((role) => ({ role, users: roles[role] ?? 0 })),
    membership: { withAccess: members.distinctMembers, withoutAccess: Math.max(0, total - members.distinctMembers) },
    active: { asOf: asOf.toISOString(), windows: active, sources: ACTIVITY_SOURCES },
  };
}
