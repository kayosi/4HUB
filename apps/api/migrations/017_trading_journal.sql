-- Personal trading journal (Prompt 9). Every table is owned by one user and every query is scoped by user_id.
-- There is NO broker or MT5 connector in 4HUB yet, so nothing here is populated automatically: trading_accounts and journal_trades exist so a
-- future read-only provider adapter (src/journal/provider.ts) has somewhere to write. Money is integer minor units of the account currency.

-- A trading account a member has consented to link, READ-ONLY. No credential of any kind is stored here: provider access, when it exists,
-- is held in backend configuration, never in this table and never in the browser.
create table trading_accounts (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null,
  external_account_id text not null,
  label text not null default '',
  currency text,
  timezone text,
  status text not null check (status in ('connected', 'error', 'disconnected')),
  consented_at timestamptz not null,
  last_synced_at timestamptz,
  last_sync_status text check (last_sync_status is null or last_sync_status in ('ok', 'error')),
  last_sync_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider, external_account_id)
);
create index trading_accounts_user_idx on trading_accounts(user_id);

-- Trades as reported by the provider. (account_id, provider_trade_id) is unique, so re-importing a trade updates it instead of duplicating it.
create table journal_trades (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid not null references trading_accounts(id) on delete cascade,
  provider_trade_id text not null,
  symbol text not null,
  direction text not null check (direction in ('buy', 'sell')),
  volume double precision not null check (volume > 0),
  opened_at timestamptz not null,
  closed_at timestamptz,
  entry_price double precision not null,
  exit_price double precision,
  stop_loss double precision,
  take_profit double precision,
  profit_minor integer,
  commission_minor integer not null default 0,
  swap_minor integer not null default 0,
  fee_minor integer not null default 0,
  currency text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, provider_trade_id),
  check (closed_at is null or profit_minor is not null)
);
create index journal_trades_user_closed_idx on journal_trades(user_id, closed_at);
create index journal_trades_account_idx on journal_trades(account_id);

-- Written reflections. trade_id is set null (not cascaded) if the trade disappears, so a member never loses what they wrote.
create table journal_entries (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  trade_id uuid references journal_trades(id) on delete set null,
  kind text not null check (kind in ('trade', 'day', 'week', 'general')),
  -- Calendar days are stored as YYYY-MM-DD text (validated by the API): the driver turns `date` columns into timezone-shifting JS Dates, a classic off-by-one-day bug.
  period_start text,
  period_end text,
  title text not null default '',
  strategy text not null default '',
  reason text not null default '',
  emotion_before text check (emotion_before is null or emotion_before in ('calm', 'confident', 'neutral', 'excited', 'anxious', 'frustrated', 'fearful')),
  emotion_after text check (emotion_after is null or emotion_after in ('calm', 'confident', 'neutral', 'excited', 'anxious', 'frustrated', 'fearful')),
  went_well text not null default '',
  went_wrong text not null default '',
  lessons text not null default '',
  improve text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index journal_entries_user_idx on journal_entries(user_id, created_at);
create index journal_entries_trade_idx on journal_entries(trade_id);

-- Personal goals. Progress is entered by the member (journal_goal_updates keeps the history); nothing here is a profit target.
create table journal_goals (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  description text not null default '',
  unit text not null default '',
  target_value double precision check (target_value is null or target_value > 0),
  current_value double precision not null default 0 check (current_value >= 0),
  start_date text not null,
  end_date text,
  status text not null default 'active' check (status in ('active', 'achieved', 'missed', 'paused')),
  reflection text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index journal_goals_user_idx on journal_goals(user_id, status);

create table journal_goal_updates (
  id uuid primary key,
  goal_id uuid not null references journal_goals(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  value double precision not null check (value >= 0),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index journal_goal_updates_goal_idx on journal_goal_updates(goal_id, created_at);
