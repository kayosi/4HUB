-- Product versions and customer reviews (Prompt 5D).

-- A release of a listing. Its files reuse the protected product-file storage and the existing download gate.
create table marketplace_versions (
  id uuid primary key,
  product_id uuid not null references marketplace_products(id) on delete cascade,
  version text not null,
  -- Stored as UTC midnight; the API speaks YYYY-MM-DD.
  release_date timestamptz not null,
  release_notes text not null default '',
  -- Supported platform detail for this release (e.g. "MetaTrader 4 build 1420 or newer").
  platform_notes text not null default '',
  -- "Superseded" is not stored: it is simply a published version that is not the latest one.
  status text not null default 'draft' check (status in ('draft', 'published', 'withdrawn')),
  published_at timestamptz,
  withdrawn_at timestamptz,
  -- Administrator-only. Buyers are shown a fixed sentence instead.
  withdraw_note text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, version)
);
create index marketplace_versions_product_idx on marketplace_versions(product_id, status);

-- Files with no version are the product's own files (Prompt 5B behaviour, unchanged). Files with a version belong to that release only.
alter table marketplace_product_files add column version_id uuid references marketplace_versions(id) on delete cascade;
create index marketplace_product_files_version_idx on marketplace_product_files(version_id);

-- One review per member per product, tied to the purchase that made them eligible.
create table marketplace_reviews (
  id uuid primary key,
  product_id uuid not null references marketplace_products(id),
  user_id uuid not null references users(id),
  purchase_id uuid not null references marketplace_purchases(id),
  rating integer not null check (rating between 1 and 5),
  title text not null default '',
  body text not null,
  -- Plain text only. It is never interpreted as markup, on the server or in the interface.
  status text not null default 'published' check (status in ('published', 'hidden', 'removed')),
  moderated_by uuid references users(id),
  moderated_at timestamptz,
  -- Staff-only.
  moderation_note text,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, product_id)
);
create index marketplace_reviews_product_idx on marketplace_reviews(product_id, status, created_at);
