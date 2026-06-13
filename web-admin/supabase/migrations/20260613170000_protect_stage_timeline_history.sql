-- Migration: safeguard against stale/overlapping writes that ERASE completed manufacturing history.
--
-- Root cause it defends (see Organized_Context §29.5): `updateItemInDb` does a read-modify-write on
-- `raw` with no concurrency guard. On the slower DO host, an overlapping/stale write committed AFTER a
-- QC reject and overwrote `raw.stageTimeline` with a pre-QC copy — dropping the completed
-- `inQualityCheck` entry. The wage engine rebuilds pay from the timeline, so the QC's pay silently
-- vanished, and the item was left inconsistent (status `readyForRework` with no QC step, no assignee).
--
-- Invariant enforced: for an item in ACTIVE manufacturing, the number of COMPLETED stage-timeline
-- entries (entries with a `completedAt`) can only grow or stay the same on any update — it must never
-- shrink. This holds for every legitimate path:
--   • advanceStage only appends entries / stamps completedAt → grows.
--   • undo-scan removes the OPEN (no completedAt) in* entry → completed count unchanged.
--   • Shopify sync `mergeItemRowsForShopifySync` preserves the existing raw for in-progress items
--     (built raw has no stageTimeline) → unchanged.
-- A stale lost-update write that reverts to an older, shorter history is the only thing that shrinks
-- the completed count for an active item → it is rejected loudly instead of corrupting data + wages.
--
-- Scope: only items whose NEW status is an active manufacturing stage. Terminal (shipped/delivered/
-- cancelled) and pendingConfirmation items are intentionally exempt — the Shopify sync legitimately
-- rebuilds their raw (it does NOT preserve their local timeline), and they are not in the wage path.

create or replace function public.indubindu_protect_stage_timeline_history()
returns trigger
language plpgsql
as $$
declare
  new_status text;
  old_completed integer;
  new_completed integer;
begin
  new_status := lower(btrim(coalesce(new.workflow_status, new.raw->>'currentStage', '')));

  -- Exempt terminal + pending (+ unknown/empty) statuses: their raw is legitimately rebuilt by sync.
  if new_status in ('shipped', 'delivered', 'cancelled', 'pendingconfirmation', '') then
    return new;
  end if;

  select count(*) into old_completed
  from jsonb_array_elements(coalesce(old.raw->'stageTimeline', '[]'::jsonb)) e
  where nullif(btrim(coalesce(e->>'completedAt', '')), '') is not null;

  select count(*) into new_completed
  from jsonb_array_elements(coalesce(new.raw->'stageTimeline', '[]'::jsonb)) e
  where nullif(btrim(coalesce(e->>'completedAt', '')), '') is not null;

  if new_completed < old_completed then
    raise exception
      'Refusing to drop completed stage-timeline history for item % (% completed -> %, status %). Likely a stale/overlapping write.',
      new.id, old_completed, new_completed, new_status
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

-- Fire only when `raw` actually changes, before the row is written (so a blocked write aborts cleanly
-- and the AFTER-UPDATE wage-sync trigger never runs on corrupt data).
drop trigger if exists indubindu_protect_stage_timeline_history on public.indubindu_order_items;
create trigger indubindu_protect_stage_timeline_history
before update on public.indubindu_order_items
for each row
when (old.raw is distinct from new.raw)
execute function public.indubindu_protect_stage_timeline_history();
