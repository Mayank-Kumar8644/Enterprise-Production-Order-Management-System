-- Worker cancellation notices: created when an order is cancelled while a worker is actively working on an item.
-- The app reads this table on each refresh to show a one-time popup, then marks the notice dismissed.
create table if not exists public.indubindu_worker_cancellation_notices (
  id text primary key,
  worker_id bigint not null,
  item_id text not null,
  order_id text not null,
  order_number text,
  product_name text,
  compensation_earnings numeric not null default 0,
  stage_at_cancel text not null,
  cancelled_at timestamptz not null,
  dismissed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists indubindu_worker_cancellation_notices_worker_idx
  on public.indubindu_worker_cancellation_notices (worker_id, dismissed_at);

create index if not exists indubindu_worker_cancellation_notices_item_idx
  on public.indubindu_worker_cancellation_notices (item_id);

-- RLS: Allow all authenticated (service role / anon with right key) — same as other tables
alter table public.indubindu_worker_cancellation_notices enable row level security;

-- Allow reads for anyone with the anon key (app reads its own worker notices)
create policy "Allow all reads" on public.indubindu_worker_cancellation_notices
  for select using (true);

-- Allow insert/update with service role (server-side cancellation handler)
create policy "Allow service writes" on public.indubindu_worker_cancellation_notices
  for all using (true) with check (true);
