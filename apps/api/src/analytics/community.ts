import type { Db } from '../db/index.js';
import { bucketed, fill } from './series.js';
import type { Range } from './range.js';

const n = (v: unknown) => Number(v ?? 0);
const TOP = 10;

export async function communityReport(db: Db, range: Range) {
  const lo = range.from; const hi = range.toExclusive;
  const one = async (sql: string, params: unknown[] = []) => n((await db.query<{ c: string }>(sql, params)).rows[0]?.c);
  const grouped = async (sql: string) => Object.fromEntries((await db.query<{ k: string; c: string }>(sql, [lo, hi])).rows.map((r) => [r.k, n(r.c)]));

  const msg = await bucketed(db, range, { source: 'room_messages m', time: 'm.created_at', measures: { messages: 'count(*)', participants: 'count(distinct m.author_id)', removed: 'sum(case when m.deleted_at is not null or m.hidden_at is not null then 1 else 0 end)' } });
  const messages = fill(range, msg, ['messages', 'participants', 'removed'] as const);
  const participants = await one('select count(distinct author_id) as c from room_messages where created_at >= $1 and created_at < $2', [lo, hi]);

  const rooms = (await db.query<{ id: string; name: string; messages: string; posters: string }>(
    `select r.id, r.name, count(*) as messages, count(distinct m.author_id) as posters from room_messages m join community_rooms r on r.id = m.room_id
      where m.created_at >= $1 and m.created_at < $2 group by r.id, r.name order by count(*) desc, r.name asc limit ${TOP}`, [lo, hi])).rows
    .map((r) => ({ roomId: r.id, name: r.name, messages: n(r.messages), posters: n(r.posters) }));

  const filed = await bucketed(db, range, { source: 'message_reports r', time: 'r.created_at', measures: { reports: 'count(*)' } });
  const reports = fill(range, filed, ['reports'] as const);
  return {
    rooms: { active: await one('select count(*) as c from community_rooms where archived_at is null'), archived: await one('select count(*) as c from community_rooms where archived_at is not null'), busiest: rooms },
    messages: { total: messages.reduce((s, p) => s + p.messages, 0), removedOrHidden: messages.reduce((s, p) => s + p.removed, 0), participants, series: messages.map((p) => ({ bucket: p.bucket, start: p.start, end: p.end, messages: p.messages, participants: p.participants })) },
    moderation: {
      reportsFiled: reports.reduce((s, p) => s + p.reports, 0),
      filedByStatus: await grouped('select status as k, count(*) as c from message_reports where created_at >= $1 and created_at < $2 group by status'),
      byReason: await grouped('select reason as k, count(*) as c from message_reports where created_at >= $1 and created_at < $2 group by reason'),
      openNow: await one("select count(*) as c from message_reports where status = 'open'"),
      closedInRange: await grouped("select status as k, count(*) as c from message_reports where status <> 'open' and resolved_at >= $1 and resolved_at < $2 group by status"),
      restrictionsIssued: await grouped('select type as k, count(*) as c from user_restrictions where created_at >= $1 and created_at < $2 group by type'),
      messagesHidden: await one('select count(*) as c from room_messages where hidden_at >= $1 and hidden_at < $2', [lo, hi]),
      series: reports.map((p) => ({ bucket: p.bucket, start: p.start, end: p.end, reports: p.reports })),
    },
  };
}
