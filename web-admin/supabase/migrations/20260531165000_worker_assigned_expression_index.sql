create index if not exists indubindu_order_items_assigned_worker_expr_idx
  on public.indubindu_order_items ((raw->>'assignedWorkerId'));
