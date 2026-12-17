-- Text lengths (title 3-120, description 500, name 100, message 1000, ...) are enforced by the API's validation, as in the other tables.
-- Prompt 7: public learning resources (YouTube videos an administrator adds) and training requests from people who want an instructor.
-- Only the 11-character YouTube video id is stored; every address (watch page, player, preview image) is built from it on the server.
create table resources (
  id uuid primary key default gen_random_uuid(),
  title text not null check (title <> ''),
  description text,
  youtube_id text not null check (youtube_id <> ''),
  status text not null default 'published' check (status in ('draft', 'published')),
  sort_order integer not null default 0,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The public list: published only, in the administrator's order, newest first within the same order.
create index resources_public_idx on resources (status, sort_order, created_at);

create table training_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  name text not null check (name <> ''),
  email text not null check (email <> ''),
  phone text,
  level text not null check (level in ('beginner', 'intermediate', 'advanced')),
  interest text not null check (interest in ('resources', 'instructor', 'both')),
  message text,
  status text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index training_requests_status_idx on training_requests (status, created_at);
-- Repeat-submission check (same address, last day).
create index training_requests_email_idx on training_requests (email, created_at);
