-- Signal lifecycle and track-record support (Prompt 5E).
-- Extends the existing signals/signal_updates structures; nothing is duplicated and no historical row is rewritten.

-- When the entry price was reached (recorded by an administrator; there is no market-data feed, so it is never inferred).
alter table signals add column entry_reached_at timestamptz;
-- When the outcome actually happened, as stated by the administrator. closed_at remains "when 4HUB recorded it".
alter table signals add column result_at timestamptz;

-- New outcomes: a manual close (outcome known only from the recorded pips) and an expiry (never entered).
-- PostgreSQL names the original inline checks signals_result_check / signal_updates_kind_check; the in-memory test database names them
-- signals_constraint_5 / signal_updates_constraint_1. Each name that does not exist on the engine in use is skipped by IF EXISTS.
alter table signals drop constraint if exists signals_result_check;
alter table signals drop constraint if exists signals_constraint_5;
alter table signals add constraint signals_result_values
  check (result is null or result in ('tp_hit', 'sl_hit', 'breakeven', 'cancelled', 'closed_manual', 'expired'));

-- New audit kinds: entry reached, and a correction of a recorded outcome.
alter table signal_updates drop constraint if exists signal_updates_kind_check;
alter table signal_updates drop constraint if exists signal_updates_constraint_1;
alter table signal_updates add constraint signal_updates_kind_values
  check (kind in ('created', 'edited', 'sl_moved', 'tp_updated', 'note', 'closed', 'entry_reached', 'outcome_corrected'));
