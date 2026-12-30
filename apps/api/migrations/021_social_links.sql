-- Official social accounts shown on the public site, one per platform. Addresses are validated by the API.
create table social_links (
  platform text primary key check (platform in ('whatsapp', 'telegram', 'youtube', 'instagram', 'x', 'tiktok', 'facebook')),
  url text not null check (url <> ''),
  handle text not null default '',
  description text not null default '',
  updated_at timestamptz not null default now()
);
