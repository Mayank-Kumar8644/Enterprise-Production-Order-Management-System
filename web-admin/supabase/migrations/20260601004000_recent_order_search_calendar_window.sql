drop function if exists public.indubindu_upsert_order_search_recent(text[], integer);
drop function if exists public.indubindu_refresh_order_search_recent(integer);

create or replace function public.indubindu_order_search_recent_cutoff(
  p_window_months integer default 2
)
returns timestamptz
language sql
stable
as $$
  select date_trunc('month', now()) - make_interval(months => greatest(coalesce(p_window_months, 2), 1) - 1);
$$;

create or replace function public.indubindu_upsert_order_search_recent(
  p_order_ids text[],
  p_window_months integer default 2
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cutoff timestamptz := public.indubindu_order_search_recent_cutoff(p_window_months);
  affected integer := 0;
begin
  if p_order_ids is null or array_length(p_order_ids, 1) is null then
    return 0;
  end if;

  delete from public.indubindu_order_search_recent search_rows
  where search_rows.order_id = any(p_order_ids)
    and (
      search_rows.created_at is null
      or search_rows.created_at < cutoff
      or not exists (
        select 1
        from public.indubindu_orders orders
        where orders.id = search_rows.order_id
          and orders.created_at >= cutoff
      )
    );

  insert into public.indubindu_order_search_recent (
    order_id,
    shopify_order_id,
    order_number,
    customer_name,
    customer_email,
    customer_phone,
    customer_phone_digits,
    payment_type,
    status,
    fulfillment_status,
    order_value,
    total_items,
    created_at,
    updated_at,
    search_text,
    item_search_text,
    indexed_at
  )
  select
    orders.id,
    orders.shopify_order_id,
    orders.order_number,
    orders.customer_name,
    orders.customer_email,
    orders.customer_phone,
    coalesce(orders.customer_phone_digits, regexp_replace(coalesce(orders.customer_phone, ''), '\D', '', 'g')),
    orders.payment_type,
    orders.status,
    orders.fulfillment_status,
    coalesce(orders.order_value, 0),
    coalesce(orders.total_items, 0),
    orders.created_at,
    orders.updated_at,
    lower(concat_ws(' ',
      orders.id,
      orders.shopify_order_id,
      orders.order_number,
      orders.customer_name,
      orders.customer_email,
      orders.customer_phone,
      coalesce(orders.customer_phone_digits, regexp_replace(coalesce(orders.customer_phone, ''), '\D', '', 'g')),
      orders.payment_type,
      orders.status,
      orders.fulfillment_status,
      orders.order_notes,
      orders.address,
      orders.pincode
    )),
    lower(coalesce(items.item_terms, '')),
    now()
  from public.indubindu_orders orders
  left join lateral (
    select string_agg(distinct concat_ws(' ',
      order_items.id,
      order_items.order_number,
      order_items.product_name,
      order_items.product_code,
      order_items.production_codes,
      order_items.sku,
      order_items.size,
      order_items.barcode,
      order_items.workflow_status,
      order_items.inventory_status
    ), ' ') as item_terms
    from public.indubindu_order_items order_items
    where order_items.order_id = orders.id
  ) items on true
  where orders.id = any(p_order_ids)
    and orders.created_at >= cutoff
  on conflict (order_id) do update set
    shopify_order_id = excluded.shopify_order_id,
    order_number = excluded.order_number,
    customer_name = excluded.customer_name,
    customer_email = excluded.customer_email,
    customer_phone = excluded.customer_phone,
    customer_phone_digits = excluded.customer_phone_digits,
    payment_type = excluded.payment_type,
    status = excluded.status,
    fulfillment_status = excluded.fulfillment_status,
    order_value = excluded.order_value,
    total_items = excluded.total_items,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at,
    search_text = excluded.search_text,
    item_search_text = excluded.item_search_text,
    indexed_at = now();

  get diagnostics affected = row_count;
  return affected;
end;
$$;

create or replace function public.indubindu_refresh_order_search_recent(
  p_window_months integer default 2
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cutoff timestamptz := public.indubindu_order_search_recent_cutoff(p_window_months);
  order_ids text[];
  affected integer := 0;
begin
  delete from public.indubindu_order_search_recent
  where created_at is null
    or created_at < cutoff;

  select coalesce(array_agg(id), array[]::text[])
  into order_ids
  from public.indubindu_orders
  where created_at >= cutoff;

  affected := public.indubindu_upsert_order_search_recent(order_ids, p_window_months);
  return affected;
end;
$$;
