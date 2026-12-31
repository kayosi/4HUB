import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataType, newDb } from 'pg-mem';
import { describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate.js';
import type { Db } from '../src/db/index.js';

describe('migration 003: premium role -> subscription', () => {
  it('converts existing "premium" role accounts into free accounts holding a one-year complimentary subscription', async () => {
    const mem = newDb();
    mem.public.registerFunction({ name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => randomUUID(), impure: true });
    const db = new (mem.adapters.createPg().Pool)() as unknown as Db;

    // a database as it was BEFORE billing: only migrations 001 and 002
    const dir = mkdtempSync(join(tmpdir(), '4hub-mig-'));
    const all = join(__dirname, '..', 'migrations');
    for (const f of readdirSync(all).filter((n) => n < '003')) copyFileSync(join(all, f), join(dir, f));
    expect(await migrate(db, dir)).toEqual(['001_init.sql', '002_profiles_and_signals.sql']);

    const ids = { prem: '11111111-1111-4111-8111-111111111111', free: '22222222-2222-4222-8222-222222222222', admin: '33333333-3333-4333-8333-333333333333' };
    for (const [email, id, role] of [['p@x.co', ids.prem, 'premium'], ['f@x.co', ids.free, 'free'], ['a@x.co', ids.admin, 'admin']] as const) {
      await db.query(`insert into users (id, email, password_hash, display_name, role) values ($1,$2,'x','U',$3)`, [id, email, role]);
    }

    expect(await migrate(db)).toEqual(['003_billing.sql', '004_community_rooms.sql', '005_room_messages.sql', '006_community_moderation.sql', '007_notifications.sql', '008_marketplace_catalogue.sql', '009_marketplace_purchases.sql', '010_marketplace_licenses.sql', '011_marketplace_versions_reviews.sql', '012_signal_performance.sql', '013_admin_audit_indexes.sql', '014_performance_indexes.sql', '015_resources_and_training.sql', '016_reactions_and_short_plans.sql', '017_trading_journal.sql', '018_signal_publish_key.sql', '019_ai_assistant.sql', '020_courses.sql', '021_social_links.sql', '022_trading_academy.sql',]); // now apply billing on top of existing data

    const users = Object.fromEntries((await db.query('select id, role from users')).rows.map((r) => [r.id, r.role]));
    expect(users).toEqual({ [ids.prem]: 'free', [ids.free]: 'free', [ids.admin]: 'admin' });

    const subs = (await db.query('select user_id, tier, source, current_period_start, current_period_end from subscriptions')).rows;
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ user_id: ids.prem, tier: 'premium', source: 'admin_grant' });
    const days = (new Date(subs[0].current_period_end).getTime() - new Date(subs[0].current_period_start).getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(365);

    const plans = (await db.query('select code, tier, price_minor, duration_days from plans order by sort_order')).rows;
    // The four original plans are unchanged and first; migration 016 only ADDS the daily and weekly plans after them.
    expect(plans.map((p) => p.code)).toEqual(['free', 'premium_monthly', 'premium_quarterly', 'premium_yearly', 'premium_daily', 'premium_weekly']);
    expect(plans.map((p) => p.duration_days)).toEqual([null, 30, 90, 365, 1, 7]);
  });
});
