create table if not exists public.indubindu_app_state (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.indubindu_shopify_credentials (
  id bigserial primary key,
  shop_domain text not null,
  client_id text,
  client_secret text,
  admin_access_token text not null,
  webhook_secret text,
  api_version text not null default '2026-01',
  token_created_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists indubindu_shopify_credentials_active_idx
  on public.indubindu_shopify_credentials (is_active, updated_at desc);

alter table public.indubindu_app_state disable row level security;
alter table public.indubindu_shopify_credentials disable row level security;