create table if not exists public.indubindu_app_state (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.indubindu_app_state disable row level security;