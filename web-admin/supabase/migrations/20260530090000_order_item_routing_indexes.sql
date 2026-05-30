create index if not exists indubindu_order_items_barcode_idx
  on public.indubindu_order_items (barcode)
  where barcode is not null;

create index if not exists indubindu_order_items_order_number_idx
  on public.indubindu_order_items (order_number);

create index if not exists indubindu_order_items_updated_idx
  on public.indubindu_order_items (updated_at desc)
  where updated_at is not null;

create index if not exists indubindu_inventory_variants_code_size_idx
  on public.indubindu_inventory_variants (product_code, size);
