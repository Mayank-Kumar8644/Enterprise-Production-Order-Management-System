-- Fabric Inventory performance:
-- 1) restock RPC now RETURNS the new totals, so a restock is a single round-trip (was rpc + select).
-- 2) Partial index so the "Total Orders" aggregate (active items that have consumed fabric) is an
--    index scan over the tiny deducted-item set instead of pulling the whole active-WIP slice.

drop function if exists public.restock_indubindu_fabric(text, numeric);
create or replace function public.restock_indubindu_fabric(p_code text, p_amount numeric)
returns table(total_added numeric, current_amount numeric)
language sql as $$
  update public.indubindu_fabrics
     set total_added    = total_added + p_amount,
         current_amount = current_amount + p_amount,
         updated_at     = now()
   where code = p_code
  returning total_added, current_amount;
$$;

create index if not exists idx_indubindu_items_fabric_deducted
  on public.indubindu_order_items (workflow_status, order_id)
  where (raw->>'fabricDeducted') = 'true';
