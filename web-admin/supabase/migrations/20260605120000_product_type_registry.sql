-- Fast Wages tab: a tiny registry of distinct product types, kept current by a
-- trigger, so /api/wages never has to scan the big order_items table to discover
-- which categories exist.
--
-- WHY:
--   indubindu_distinct_product_types() did `select distinct product_type` over
--   indubindu_order_items (~247k rows) UNION inventory on every Wages page load.
--   The wage *math* reads the small rates table and is fast; only this discovery
--   scan was slow. We replace the scan with a ~37-row lookup table that ingestion
--   maintains automatically, so opening Wages is O(#types), not O(#order_items).
--
-- BEHAVIOUR PRESERVED:
--   A brand-new Shopify product type still auto-creates a wage section. When an
--   order item (or inventory product) with a new type is inserted/updated, the
--   trigger registers that type; it appears in the grid at rate 0 until priced.

-- ── Registry table ──────────────────────────────────────────────────────────
create table if not exists public.indubindu_product_type_registry (
  product_type text primary key,
  created_at   timestamptz not null default now()
);

-- Reads happen only through the security-definer RPC below, so direct table
-- access stays locked down (consistent with the other RLS-enabled tables).
alter table public.indubindu_product_type_registry enable row level security;

-- ── One-time backfill from the existing distinct set ────────────────────────
insert into public.indubindu_product_type_registry (product_type)
select distinct btrim(product_type)
from (
  select product_type from public.indubindu_order_items
  where product_type is not null and btrim(product_type) <> ''
  union
  select product_type from public.indubindu_inventory_products
  where product_type is not null and btrim(product_type) <> ''
) t
on conflict (product_type) do nothing;

-- ── Auto-append trigger ─────────────────────────────────────────────────────
create or replace function public.indubindu_register_product_type_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.product_type is not null and btrim(new.product_type) <> '' then
    insert into public.indubindu_product_type_registry (product_type)
    values (new.product_type)
    on conflict (product_type) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists indubindu_order_items_register_type on public.indubindu_order_items;
create trigger indubindu_order_items_register_type
after insert or update of product_type
on public.indubindu_order_items
for each row
execute function public.indubindu_register_product_type_trigger();

drop trigger if exists indubindu_inventory_products_register_type on public.indubindu_inventory_products;
create trigger indubindu_inventory_products_register_type
after insert or update of product_type
on public.indubindu_inventory_products
for each row
execute function public.indubindu_register_product_type_trigger();

-- ── Point the existing discovery RPC at the registry (fast) ─────────────────
-- Same signature/contract as before, so /api/wages needs no change to its call.
create or replace function public.indubindu_distinct_product_types()
returns table(product_type text)
language sql
stable
security definer
set search_path = public
as $$
  select product_type from public.indubindu_product_type_registry
$$;

grant execute on function public.indubindu_distinct_product_types() to anon, authenticated, service_role;
