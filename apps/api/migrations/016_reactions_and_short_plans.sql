-- Signal reactions: the set becomes disappointed / trophy / fire / nervous / strong (Prompt 9).
-- Existing reactions are kept, not deleted: 'target' (target hit) becomes 'trophy', and 'like' (a thumbs-up) becomes 'strong'.
-- 'fire' is unchanged. PostgreSQL names the original inline check signal_reactions_type_check; pg-mem names it signal_reactions_constraint_1.
alter table signal_reactions drop constraint if exists signal_reactions_type_check;
alter table signal_reactions drop constraint if exists signal_reactions_constraint_1;
update signal_reactions set type = 'trophy' where type = 'target';
update signal_reactions set type = 'strong' where type = 'like';
alter table signal_reactions add constraint signal_reactions_type_values
  check (type in ('disappointed', 'trophy', 'fire', 'nervous', 'strong'));

-- Daily and weekly plans next to the existing monthly plan. ADDITIVE ONLY: no existing plan, price, payment or subscription is changed.
-- The prices below are PLACEHOLDERS (like the seed prices in 003): confirm or change them at /admin/plans before relying on them.
-- Placeholder per-day cost: daily 200, weekly 100, monthly 50 (KES), so a longer plan really is cheaper per day.
insert into plans (id, code, name, description, tier, price_minor, currency, duration_days, features, sort_order)
select 'a0000000-0000-4000-8000-000000000005', 'premium_daily', 'Premium Daily', 'Full access for 1 day.', 'premium', 20000, 'KES', 1,
  '["Everything in Free","Premium signals: entry, stop loss and targets","Chart screenshots and full analysis"]'::jsonb, 10
where not exists (select 1 from plans where code = 'premium_daily');
insert into plans (id, code, name, description, tier, price_minor, currency, duration_days, features, sort_order)
select 'a0000000-0000-4000-8000-000000000006', 'premium_weekly', 'Premium Weekly', 'Full access for 7 days.', 'premium', 70000, 'KES', 7,
  '["Everything in Free","Premium signals: entry, stop loss and targets","Chart screenshots and full analysis"]'::jsonb, 11
where not exists (select 1 from plans where code = 'premium_weekly');
