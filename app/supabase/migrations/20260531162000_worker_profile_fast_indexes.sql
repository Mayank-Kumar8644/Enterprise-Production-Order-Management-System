create index if not exists indubindu_order_items_assigned_worker_active_idx
  on public.indubindu_order_items ((raw->>'assignedWorkerId'), workflow_status)
  where raw ? 'assignedWorkerId'
    and workflow_status not in ('shipped', 'delivered', 'cancelled');

create index if not exists indubindu_worker_wage_events_worker_completed_idx
  on public.indubindu_worker_wage_events (worker_id, completed_at desc);
