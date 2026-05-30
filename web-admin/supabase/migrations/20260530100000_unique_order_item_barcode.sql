create unique index if not exists indubindu_order_items_barcode_unique_idx
  on public.indubindu_order_items (barcode)
  where nullif(btrim(barcode), '') is not null;
