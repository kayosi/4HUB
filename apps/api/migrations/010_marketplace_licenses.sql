-- Licences for purchased marketplace products (Prompt 5C). A licence is issued in the same transaction that grants the purchase
-- entitlement, so it can never exist without a verified purchase. Validation is read-only apart from usage bookkeeping.
create table marketplace_licenses (
  id uuid primary key,
  -- The public identifier an owner pastes into their bot. Random (80 bits), never derived from an id, name or email.
  license_key text not null unique,
  -- Copied from the purchase when the licence is issued (never from a request); kept here so ownership checks need no join.
  user_id uuid not null references users(id),
  product_id uuid not null references marketplace_products(id),
  -- One licence per purchase: issuing twice (retries, replays) finds the existing row.
  purchase_id uuid not null unique references marketplace_purchases(id),
  -- 'expired' is DERIVED from expires_at when read; the stored value is normally active, suspended or revoked.
  status text not null default 'active' check (status in ('active', 'expired', 'suspended', 'revoked')),
  -- Fixed vocabulary shown to the owner. The administrator's free-text note below is never shown to them.
  reason_code text check (reason_code is null or reason_code in ('refunded', 'admin')),
  status_note text,
  -- Null = does not expire. Marketplace products are one-off purchases, so purchases issue perpetual licences.
  expires_at timestamptz,
  suspended_at timestamptz,
  revoked_at timestamptz,
  last_validated_at timestamptz,
  validation_count integer not null default 0,
  last_refused_at timestamptz,
  issued_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index marketplace_licenses_user_idx on marketplace_licenses(user_id, issued_at);
create index marketplace_licenses_product_idx on marketplace_licenses(product_id);
create index marketplace_licenses_status_idx on marketplace_licenses(status);
