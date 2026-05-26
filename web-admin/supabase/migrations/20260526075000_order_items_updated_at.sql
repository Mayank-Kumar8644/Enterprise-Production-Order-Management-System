alter table public.indubindu_order_items
  add column if not exists updated_at timestamptz;

update public.indubindu_order_items
set updated_at = coalesce(created_at, now())
where updated_at is null;
