create extension if not exists pg_trgm with schema extensions;

create index if not exists indubindu_orders_status_created_idx
  on public.indubindu_orders (status, created_at desc);

create index if not exists indubindu_orders_payment_status_created_idx
  on public.indubindu_orders (payment_type, status, created_at desc);

create index if not exists indubindu_orders_fulfillment_created_idx
  on public.indubindu_orders (fulfillment_status, created_at desc);

create index if not exists indubindu_orders_number_trgm_idx
  on public.indubindu_orders using gin (order_number extensions.gin_trgm_ops);

create index if not exists indubindu_orders_customer_name_trgm_idx
  on public.indubindu_orders using gin (customer_name extensions.gin_trgm_ops);

create index if not exists indubindu_orders_customer_email_trgm_idx
  on public.indubindu_orders using gin (customer_email extensions.gin_trgm_ops);

create index if not exists indubindu_orders_address_trgm_idx
  on public.indubindu_orders using gin (address extensions.gin_trgm_ops);

create index if not exists indubindu_order_items_order_created_idx
  on public.indubindu_order_items (order_id, created_at desc);

create index if not exists indubindu_order_items_workflow_created_idx
  on public.indubindu_order_items (workflow_status, created_at desc);

create index if not exists indubindu_order_items_product_code_size_idx
  on public.indubindu_order_items (product_code, size);

create index if not exists indubindu_timeline_comments_order_created_idx
  on public.indubindu_timeline_comments (order_id, created_at desc);
