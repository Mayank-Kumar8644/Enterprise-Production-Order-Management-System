create index if not exists indubindu_order_items_order_created_idx
  on public.indubindu_order_items (order_id, created_at);

create index if not exists indubindu_order_items_created_idx
  on public.indubindu_order_items (created_at desc);

create index if not exists indubindu_order_items_order_number_idx
  on public.indubindu_order_items (order_number);
