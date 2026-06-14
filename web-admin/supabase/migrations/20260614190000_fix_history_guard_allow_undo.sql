-- Fix: the stage-timeline history guard (20260613170000) was too strict — it blocked ANY reduction in
-- the count of completed timeline entries. But a legitimate undo-scan (a worker cancelling their scan)
-- re-opens the preceding ready stage by clearing its completedAt, which legitimately reduces that
-- count — so undoing a cutting/stitching/QC scan was being rejected with
-- "Refusing to drop completed stage-timeline history … Likely a stale/overlapping write."
--
-- Correct invariant: a stage that was COMPLETED in OLD must still be PRESENT (as some entry) in NEW.
--   • undo-scan re-opens a completed stage (clears completedAt) but KEEPS the entry → allowed.
--   • the stale/overlapping clobber this guard exists for REMOVES entries (reverts to an older/empty
--     snapshot), so completed stages vanish → still blocked.
-- This is strictly looser than the old rule (re-opening passes; deletion still fails), so nothing that
-- worked before regresses — it only stops rejecting legitimate undos.

create or replace function public.indubindu_protect_stage_timeline_history()
returns trigger
language plpgsql
as $$
declare
  new_status text;
  vanished_count integer;
begin
  new_status := lower(btrim(coalesce(new.workflow_status, new.raw->>'currentStage', '')));

  -- Exempt terminal + pending (+ unknown/empty) statuses: their raw is legitimately rebuilt by sync.
  if new_status in ('shipped', 'delivered', 'cancelled', 'pendingconfirmation', '') then
    return new;
  end if;

  -- Count stages that were COMPLETED in OLD but are no longer present (as any entry) in NEW.
  select count(*) into vanished_count
  from (
    select distinct btrim(e->>'stage') as stage
    from jsonb_array_elements(coalesce(old.raw->'stageTimeline', '[]'::jsonb)) e
    where nullif(btrim(coalesce(e->>'completedAt', '')), '') is not null
  ) oc
  where oc.stage is not null
    and oc.stage <> ''
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(new.raw->'stageTimeline', '[]'::jsonb)) e2
      where btrim(e2->>'stage') = oc.stage
    );

  if vanished_count > 0 then
    raise exception
      'Refusing to delete % completed stage(s) from timeline history for item % (status %). Likely a stale/overlapping write.',
      vanished_count, new.id, new_status
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;
