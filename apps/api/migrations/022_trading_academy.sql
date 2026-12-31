-- Trading Academy: structured course, server-graded assessments, MT5 demo challenge and certificates.
-- Reuses courses (structured = true), trading_accounts, journal_trades and journal_entries.
alter table courses add column structured boolean not null default false;

create table course_modules (
  id uuid primary key,
  course_id uuid not null references courses(id),
  title text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create table course_lessons (
  id uuid primary key,
  module_id uuid not null references course_modules(id),
  title text not null,
  content text not null default '',
  youtube_id text,
  position integer not null default 0,
  required boolean not null default true,
  requires_assessment boolean not null default true,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- slot is 'lesson:<lesson id>' or 'final:<course id>': one quiz per lesson and one final exam per course.
create table assessments (
  id uuid primary key,
  slot text not null unique,
  course_id uuid not null references courses(id),
  lesson_id uuid references course_lessons(id),
  settings jsonb not null,
  questions jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft', 'published')),
  updated_at timestamptz not null default now()
);
create table enrollments (
  user_id uuid not null references users(id) on delete cascade,
  course_id uuid not null references courses(id),
  enrolled_at timestamptz not null default now(),
  primary key (user_id, course_id)
);
create table lesson_progress (
  user_id uuid not null references users(id) on delete cascade,
  lesson_id uuid not null references course_lessons(id),
  started_at timestamptz not null default now(),
  passed_at timestamptz,
  primary key (user_id, lesson_id)
);
-- snapshot holds the questions (with answer keys) exactly as served, so later edits never change a result. Server only.
create table assessment_attempts (
  id uuid primary key,
  assessment_id uuid not null references assessments(id),
  user_id uuid not null references users(id) on delete cascade,
  number integer not null,
  status text not null check (status in ('open', 'submitted')),
  started_at timestamptz not null,
  expires_at timestamptz,
  submitted_at timestamptz,
  settings jsonb not null,
  snapshot jsonb not null,
  answers jsonb not null default '{}',
  score_bp integer,
  passed boolean,
  auto_submitted boolean not null default false,
  unique (user_id, assessment_id, number)
);

create table challenge_settings (
  id integer primary key,
  rules jsonb not null,
  updated_at timestamptz not null default now()
);
create table demo_challenges (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  course_id uuid not null references courses(id),
  number integer not null,
  status text not null check (status in ('in_progress', 'passed', 'failed')),
  review_required boolean not null default false,
  rules jsonb not null,
  account_key text not null,
  -- Set only while in progress: one running challenge per student and per MT5 account (no partial indexes, see conventions).
  active_user text unique,
  active_account text unique,
  account_id uuid references trading_accounts(id) on delete set null,
  login text not null,
  server text not null,
  credential_cipher text,
  started_at timestamptz not null,
  ended_at timestamptz,
  last_sync_at timestamptz,
  last_sync_status text check (last_sync_status is null or last_sync_status in ('ok', 'error')),
  metrics jsonb,
  unique (user_id, course_id, number)
);
-- Raw broker data. Rows are inserted or updated from the broker only; nothing a student sends reaches these tables.
create table challenge_deals (
  challenge_id uuid not null references demo_challenges(id) on delete cascade,
  ticket text not null,
  data jsonb not null,
  primary key (challenge_id, ticket)
);
create table challenge_positions (
  challenge_id uuid not null references demo_challenges(id) on delete cascade,
  position_id text not null,
  data jsonb not null,
  primary key (challenge_id, position_id)
);
create table challenge_equity (
  challenge_id uuid not null references demo_challenges(id) on delete cascade,
  at timestamptz not null,
  balance_minor integer not null,
  equity_minor integer not null,
  primary key (challenge_id, at)
);
create table challenge_violations (
  id uuid primary key,
  challenge_id uuid not null references demo_challenges(id) on delete cascade,
  rule text not null,
  ref text not null,
  occurred_at timestamptz not null,
  observed text not null,
  allowed text not null,
  explanation text not null,
  status text not null check (status in ('confirmed', 'review', 'dismissed')),
  resolved_by uuid references users(id),
  resolved_note text,
  created_at timestamptz not null default now(),
  unique (challenge_id, rule, ref)
);

create table certificates (
  id uuid primary key,
  user_id uuid not null references users(id),
  course_id uuid not null references courses(id),
  challenge_id uuid not null references demo_challenges(id),
  number text not null unique,
  code text not null unique,
  display_name text not null,
  program_name text not null,
  awarded_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  revoke_reason text,
  unique (user_id, course_id)
);

alter table journal_entries add column market_conditions text not null default '';
alter table journal_entries add column followed_plan boolean;

alter table notifications drop constraint if exists notifications_category_check;
alter table notifications drop constraint if exists notifications_constraint_1;
alter table notifications add constraint notifications_category_values
  check (category in ('signal', 'subscription', 'payment', 'community', 'announcement', 'academy'));
