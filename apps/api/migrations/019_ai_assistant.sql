-- 4HUB AI. Conversations are private to their owner; usage rows are the server-side quota ledger; knowledge documents are the approved
-- material answers are grounded in. Chart screenshots are never stored. Lengths are enforced by the API (pg-mem has no length()).
create table ai_conversations (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_conversations_user_idx on ai_conversations (user_id);

create table ai_messages (
  id uuid primary key,
  conversation_id uuid not null references ai_conversations(id) on delete cascade,
  position integer not null,
  role text not null check (role in ('user', 'assistant')),
  kind text not null check (kind in ('chat', 'chart', 'signal', 'journal')),
  content text not null,
  sources text not null default '[]',
  created_at timestamptz not null default now()
);
create index ai_messages_conversation_idx on ai_messages (conversation_id);

-- One row per counted request. The unique (user_id, day, slot) is what stops parallel requests from exceeding the daily allowance.
-- `day` is a UTC calendar day as YYYY-MM-DD text. Rows are kept when a conversation is deleted, so deleting never refunds usage.
create table ai_usage (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  day text not null,
  slot integer not null check (slot > 0),
  kind text not null check (kind in ('chat', 'chart', 'signal', 'journal')),
  status text not null check (status in ('reserved', 'completed')),
  request_key text not null,
  message_id uuid,
  model text,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now(),
  unique (user_id, day, slot),
  unique (user_id, request_key)
);

create table ai_knowledge (
  id uuid primary key,
  title text not null check (title <> ''),
  body text not null check (body <> ''),
  category text not null check (category in ('golden_bull', 'education')),
  access text not null check (access in ('free', 'premium')),
  status text not null check (status in ('draft', 'published')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
