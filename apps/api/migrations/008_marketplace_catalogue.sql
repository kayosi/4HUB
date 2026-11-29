-- Marketplace catalogue for trading bots and Expert Advisors. Browsing and administration only:
-- there are deliberately no purchase, license or download tables here (see Prompt 5A scope).
create table marketplace_products (
  id uuid primary key,
  -- URL name, fixed at creation so links never break.
  slug text not null unique,
  name text not null,
  -- Short text for cards and search results; the long description is for the detail page.
  summary text not null,
  description text not null,
  platform text not null check (platform in ('mt4', 'mt5', 'ctrader')),
  -- What it is: an Expert Advisor (EA) or a trading bot (including cTrader cBots).
  kind text not null check (kind in ('expert_advisor', 'trading_bot')),
  -- Trading style, used to browse.
  category text not null check (category in ('scalping', 'trend_following', 'grid', 'news_trading', 'hedging', 'multi_strategy', 'other')),
  version text not null,
  -- The developer or publisher shown to buyers (display name only).
  publisher text not null,
  pricing text not null check (pricing in ('free', 'paid')),
  -- Integer minor units, like plans and payments. The currency is the marketplace currency at the time of listing.
  price_minor integer not null default 0 check (price_minor >= 0),
  currency text not null,
  -- What a visitor can expect: open for sale, announced for later, or temporarily withdrawn.
  availability text not null default 'coming_soon' check (availability in ('available', 'coming_soon', 'unavailable')),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by uuid not null references users(id),
  updated_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  archived_at timestamptz,
  -- Free means zero and paid means a real price, even if the API is bypassed.
  constraint marketplace_price_matches_pricing check ((pricing = 'free' and price_minor = 0) or (pricing = 'paid' and price_minor > 0))
);
create index marketplace_products_browse_idx on marketplace_products(status, platform, kind);
create index marketplace_products_published_idx on marketplace_products(status, published_at);

create table marketplace_product_images (
  id uuid primary key,
  product_id uuid not null references marketplace_products(id) on delete cascade,
  -- Opaque key of the file in private storage (see storage/index.ts); never derived from the uploaded file name.
  storage_key text not null unique,
  content_type text not null,
  size_bytes integer not null,
  -- Describes the image for people who cannot see it.
  alt_text text not null default '',
  -- 0 is the cover image shown on cards.
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index marketplace_product_images_product_idx on marketplace_product_images(product_id);
