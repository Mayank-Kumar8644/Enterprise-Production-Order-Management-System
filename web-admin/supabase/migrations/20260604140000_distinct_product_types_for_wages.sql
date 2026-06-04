-- Complete, future-proof discovery of every product type for the Wages tab.
--
-- /api/wages previously discovered categories from only the most-recent 1000
-- order_items, so a product type that appears only on older items could be
-- missing from the rate grid. This function returns the full DISTINCT set of
-- product types across order_items + inventory_products, so every category
-- (now and any new Shopify type fetched in future) gets a wage section. New
-- types start at rate 0 and update automatically once a rate is saved.

create or replace function public.indubindu_distinct_product_types()
returns table(product_type text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct t.product_type
  from (
    select product_type
    from public.indubindu_order_items
    where product_type is not null and btrim(product_type) <> ''
    union
    select product_type
    from public.indubindu_inventory_products
    where product_type is not null and btrim(product_type) <> ''
  ) t
$$;

grant execute on function public.indubindu_distinct_product_types() to anon, authenticated, service_role;
