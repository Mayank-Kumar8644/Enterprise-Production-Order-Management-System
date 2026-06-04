-- Migration: reliability hardening for (a) the dashboard refresh signal and
-- (b) the wage-rate rebuild. Neither changes pay math or the workflow.
--
-- WHY:
--  1) The refresh signal version was bumped with a read-then-upsert (SELECT max+1,
--     UPSERT). Under concurrent mutations two callers can read the same version and
--     both write version+1, losing an increment (and a refresh). An atomic SQL
--     UPDATE ... SET version = version + 1 removes the race. We also add a `payload`
--     column so a signal can name exactly what changed (item/order/worker) for
--     future *selective* refresh instead of a full-dashboard refetch.
--  2) indubindu_rebuild_worker_wages() TRUNCATEd the entire wage ledger and then
--     rebuilt every item in one synchronous call. As data grows that can hit the
--     statement timeout; if it fails mid-way the ledger is left blank/stale and the
--     /api/wages POST swallowed the error. We make it NON-DESTRUCTIVE: the per-item
--     rebuild (indubindu_rebuild_worker_wage_events_for_item) already deletes+reinserts
--     a single item's rows idempotently (ON CONFLICT DO UPDATE), so looping over all
--     items rebuilds correctly WITHOUT ever globally truncating the table. A failed/
--     timed-out run can no longer blank the ledger. We also raise the per-call
--     statement_timeout so a full rate-change rebuild completes.

-- ── (1) Scoped payload column + atomic bump RPC ─────────────────────────────
alter table public.indubindu_dashboard_refresh_signals
  add column if not exists payload jsonb;

create or replace function public.indubindu_bump_dashboard_refresh_signal(
  p_reason text default 'data-change',
  p_payload jsonb default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  new_version bigint;
begin
  insert into public.indubindu_dashboard_refresh_signals (id, version, reason, payload, updated_at)
  values ('global', 1, p_reason, p_payload, now())
  on conflict (id) do update
    set version = public.indubindu_dashboard_refresh_signals.version + 1,
        reason = excluded.reason,
        payload = excluded.payload,
        updated_at = now()
  returning version into new_version;

  return new_version;
end;
$$;

-- ── (2) Non-destructive, timeout-resistant full wage rebuild ────────────────
create or replace function public.indubindu_rebuild_worker_wages()
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
as $function$
declare
  item_record record;
  rebuilt_count integer := 0;
begin
  -- Give a broad rate-change rebuild room to finish in one shot. This is the
  -- replacement for the previous TRUNCATE-everything approach.
  set local statement_timeout = '170s';

  -- Rebuild each item that has a timeline. The per-item function deletes only
  -- THAT item's wage rows and re-inserts the current ones (upsert), so we never
  -- blank the whole ledger and a partial run leaves all other items intact.
  for item_record in
    select id
    from public.indubindu_order_items
    where raw ? 'stageTimeline'
      and jsonb_array_length(raw->'stageTimeline') > 0
  loop
    perform public.indubindu_rebuild_worker_wage_events_for_item(item_record.id);
    rebuilt_count := rebuilt_count + 1;
  end loop;

  -- Keep cancellation compensation in step with current rates (unchanged behaviour).
  update public.indubindu_worker_cancellation_notices n
  set compensation_earnings = public.indubindu_wage_rate_for(
    public.indubindu_wage_role_for_stage(n.stage_at_cancel),
    coalesce(i.product_type, i.raw->>'productType', '__misc__')
  )
  from public.indubindu_order_items i
  where n.item_id = i.id;

  -- Recompute the daily rollup from the (intact) event ledger. This delete+insert
  -- runs inside this transaction, so it is never visible blank to readers.
  perform public.indubindu_refresh_worker_daily_wages();

  return jsonb_build_object(
    'rebuiltItems', rebuilt_count,
    'rebuiltAt', now()
  );
end;
$function$;
