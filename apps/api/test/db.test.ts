import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';
import { migrate } from '../src/db/migrate.js';

describe('migrations', () => {
  it('are idempotent and create the core tables', async () => {
    const { db } = await makeApp(); // makeApp already migrated once
    expect(await migrate(db)).toEqual([]);
    const { rows } = await db.query('select name from schema_migrations order by name');
    expect(rows.map((r: { name: string }) => r.name)).toEqual(["001_init.sql", "002_profiles_and_signals.sql", "003_billing.sql", "004_community_rooms.sql", "005_room_messages.sql", "006_community_moderation.sql", "007_notifications.sql", "008_marketplace_catalogue.sql", "009_marketplace_purchases.sql", "010_marketplace_licenses.sql", "011_marketplace_versions_reviews.sql", "012_signal_performance.sql", "013_admin_audit_indexes.sql", "014_performance_indexes.sql", "015_resources_and_training.sql", "016_reactions_and_short_plans.sql", "017_trading_journal.sql", "018_signal_publish_key.sql", "019_ai_assistant.sql", "020_courses.sql", "021_social_links.sql", "022_trading_academy.sql"]);
    await expect(db.query('select 1 from users')).resolves.toBeDefined();
  });
});
