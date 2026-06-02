create unique index if not exists indubindu_orders_order_number_unique_idx
  on public.indubindu_orders (order_number);

create index if not exists indubindu_orders_shopify_order_exact_idx
  on public.indubindu_orders (shopify_order_id);
