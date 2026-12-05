-- Marketplace purchases and protected downloads (Prompt 5B).
-- Money goes through the EXISTING payments pipeline: a product payment is a payments row with product_id instead of plan_id.
-- Everything that decides access (verified payment, idempotent webhooks, refunds) is therefore the same code that protects subscriptions.
alter table payments alter column plan_id drop not null;
alter table payments add column product_id uuid references marketplace_products(id);
-- A payment is for a plan or for a product, never for nothing (the application also forbids both at once).
alter table payments add constraint payments_has_target check (plan_id is not null or product_id is not null);
create index payments_product_idx on payments(product_id);

-- Downloadable files of a listing. Kept in private storage under a random key; there is no public URL for any of them.
create table marketplace_product_files (
  id uuid primary key,
  product_id uuid not null references marketplace_products(id) on delete cascade,
  storage_key text not null unique,
  -- Sanitised display name used as the download name. Never used to build a storage path.
  file_name text not null,
  extension text not null,
  size_bytes integer not null check (size_bytes > 0),
  sha256 text not null,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
create index marketplace_product_files_product_idx on marketplace_product_files(product_id);

-- One row per acquisition: a paid purchase (linked to its payment) or a free acquisition.
-- Status tracks the money side: pending -> completed | failed | cancelled, and completed -> refunded.
-- Access is "completed and not revoked"; nothing else grants it.
create table marketplace_purchases (
  id uuid primary key,
  user_id uuid not null references users(id),
  product_id uuid not null references marketplace_products(id),
  source text not null check (source in ('payment', 'free')),
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'cancelled', 'refunded')),
  -- A payment can belong to at most one purchase.
  payment_id uuid unique references payments(id),
  amount_minor integer not null default 0 check (amount_minor >= 0),
  currency text not null,
  -- What the buyer bought, frozen at purchase time (later edits or archiving never rewrite history).
  product_snapshot jsonb not null,
  -- "<user>:<product>" while this row is the member's active entitlement, otherwise null. Unique, so a member can hold
  -- at most one active entitlement per product even under simultaneous requests.
  entitlement_key text unique,
  completed_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index marketplace_purchases_user_idx on marketplace_purchases(user_id, created_at);
create index marketplace_purchases_product_idx on marketplace_purchases(product_id);

-- Download history (also what the per-member download limit counts). file_id has no foreign key on purpose:
-- removing a file must not erase the record that it was downloaded.
create table marketplace_downloads (
  id uuid primary key,
  user_id uuid not null references users(id),
  product_id uuid not null references marketplace_products(id),
  purchase_id uuid references marketplace_purchases(id),
  file_id uuid not null,
  file_name text not null,
  created_at timestamptz not null default now()
);
create index marketplace_downloads_member_idx on marketplace_downloads(user_id, product_id, created_at);
create index marketplace_downloads_purchase_idx on marketplace_downloads(purchase_id);
