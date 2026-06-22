-- Migration: Stored fabric -> products index ("Used By").
--
-- Previously the "Used By" count and product list were recomputed on every Fabric tab load by scanning
-- the ENTIRE indubindu_product_fabric_requirements table into an in-memory map. This persists that
-- association so reads are O(1)/indexed instead:
--
--   * indubindu_fabric_products       - one row per (fabric_code, product_code): the materialized
--                                       reverse index of which products use each fabric.
--   * indubindu_fabrics.used_by_count - denormalized count of distinct products per fabric, so the
--                                       fabric list reads it straight off the fabric row.
--
-- Maintained by the app whenever a product's fabric requirements are written (single-item detection or
-- bulk sync), and recomputed atomically via recount_indubindu_fabric_used_by().

alter table public.indubindu_fabrics
  add column if not exists used_by_count integer not null default 0;

create table if not exists public.indubindu_fabric_products (
  fabric_code   text not null,
  product_code  text not null,
  product_id    text not null default '',
  product_title text not null default '',
  image_url     text not null default '',
  updated_at    timestamptz not null default now(),
  primary key (fabric_code, product_code)
);

create index if not exists idx_indubindu_fabric_products_code
  on public.indubindu_fabric_products (fabric_code);

create index if not exists idx_indubindu_fabric_products_product
  on public.indubindu_fabric_products (product_code);

-- Recompute used_by_count for the given fabric codes from the live index (atomic, exact).
create or replace function public.recount_indubindu_fabric_used_by(p_codes text[])
returns void language sql as $$
  update public.indubindu_fabrics f
     set used_by_count = coalesce((
           select count(*) from public.indubindu_fabric_products fp
            where fp.fabric_code = f.code
         ), 0),
         updated_at = now()
   where f.code = any(p_codes);
$$;

-- One-time backfill of the index from existing per-product requirements.
insert into public.indubindu_fabric_products (fabric_code, product_code, product_id, product_title, image_url)
select distinct
       trim(r->>'fabric_code') as fabric_code,
       pfr.product_code,
       pfr.product_id,
       pfr.product_title,
       pfr.image_url
  from public.indubindu_product_fabric_requirements pfr,
       lateral jsonb_array_elements(pfr.requirements) as r
 where coalesce(trim(r->>'fabric_code'), '') <> ''
   and coalesce(trim(pfr.product_code), '') <> ''
on conflict (fabric_code, product_code) do update
   set product_id = excluded.product_id,
       product_title = excluded.product_title,
       image_url = excluded.image_url,
       updated_at = now();

-- One-time backfill of the denormalized counts for every fabric.
update public.indubindu_fabrics f
   set used_by_count = coalesce((
         select count(*) from public.indubindu_fabric_products fp
          where fp.fabric_code = f.code
       ), 0);
