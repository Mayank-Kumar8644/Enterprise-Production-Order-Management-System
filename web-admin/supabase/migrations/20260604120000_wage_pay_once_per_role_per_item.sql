-- Migration: Pay each wage role at most once per item (fixes QC double-pay on rework).
--
-- When an item is rejected at QC and later QC'd again, its stageTimeline gains a
-- second `inQualityCheck` entry with a different completedAt. The wage rebuild
-- emitted one event per timeline entry, so the QC worker was paid twice for the
-- same item (web showed two rows + doubled total; the app doubled the total too).
--
-- Fix: when rebuilding wage events for an item, keep only the FIRST (earliest, by
-- timeline order) paid entry per wage role. Rework stages remain unpaid as before.

create or replace function public.indubindu_rebuild_worker_wage_events_for_item(p_item_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item_row public.indubindu_order_items%rowtype;
  entry jsonb;
  stage_name text;
  role_name text;
  worker_id_text text;
  parsed_worker_id bigint;
  completed_at_value timestamptz;
  product_type_name text;
  rate_value numeric;
  work_date_value date;
  affected_worker_ids bigint[] := array[]::bigint[];
  affected_dates date[] := array[]::date[];
  seen_roles text[] := array[]::text[];
begin
  select *
    into item_row
    from public.indubindu_order_items
    where id = p_item_id;

  if not found then
    return;
  end if;

  select coalesce(array_agg(distinct worker_id), array[]::bigint[])
    into affected_worker_ids
    from public.indubindu_worker_wage_events
    where item_id = p_item_id;

  select coalesce(array_agg(distinct work_date), array[]::date[])
    into affected_dates
    from public.indubindu_worker_wage_events
    where item_id = p_item_id;

  delete from public.indubindu_worker_wage_events
  where item_id = p_item_id;

  for entry in
    select value
    from jsonb_array_elements(coalesce(item_row.raw->'stageTimeline', '[]'::jsonb))
  loop
    stage_name := btrim(coalesce(entry->>'stage', ''));
    role_name := public.indubindu_wage_role_for_stage(stage_name);

    if role_name is null or stage_name in ('readyForRework', 'inRework', 'rework') then
      continue;
    end if;

    worker_id_text := btrim(coalesce(entry->>'workerId', ''));
    if worker_id_text !~ '^[0-9]+$' then
      continue;
    end if;

    begin
      completed_at_value := nullif(btrim(coalesce(entry->>'completedAt', '')), '')::timestamptz;
    exception when others then
      completed_at_value := null;
    end;

    if completed_at_value is null then
      continue;
    end if;

    -- Pay each role only once per item: skip any later occurrence of a role we
    -- have already emitted (e.g. a second QC pass after rework). Timeline entries
    -- are appended chronologically, so the first valid entry is the earliest.
    if role_name = any(seen_roles) then
      continue;
    end if;
    seen_roles := array_append(seen_roles, role_name);

    parsed_worker_id := worker_id_text::bigint;
    product_type_name := coalesce(nullif(item_row.product_type, ''), nullif(item_row.raw->>'productType', ''), '__misc__');
    rate_value := public.indubindu_wage_rate_for(role_name, product_type_name);
    work_date_value := (completed_at_value at time zone 'Asia/Kolkata')::date;

    insert into public.indubindu_worker_wage_events (
      id,
      item_id,
      order_id,
      order_number,
      worker_id,
      worker_name,
      stage,
      wage_role,
      product_type,
      rate,
      earnings,
      completed_at,
      work_date,
      updated_at
    )
    values (
      md5(item_row.id || '|' || parsed_worker_id || '|' || stage_name || '|' || completed_at_value::text),
      item_row.id,
      item_row.order_id,
      item_row.order_number,
      parsed_worker_id,
      nullif(btrim(coalesce(entry->>'workerName', '')), ''),
      stage_name,
      role_name,
      product_type_name,
      rate_value,
      rate_value,
      completed_at_value,
      work_date_value,
      now()
    )
    on conflict (id) do update
      set worker_name = excluded.worker_name,
          product_type = excluded.product_type,
          rate = excluded.rate,
          earnings = excluded.earnings,
          updated_at = now();

    affected_worker_ids := array_append(affected_worker_ids, parsed_worker_id);
    affected_dates := array_append(affected_dates, work_date_value);
  end loop;

  select coalesce(array_agg(distinct value), array[]::bigint[])
    into affected_worker_ids
    from unnest(affected_worker_ids) as value;

  select coalesce(array_agg(distinct value), array[]::date[])
    into affected_dates
    from unnest(affected_dates) as value;

  perform public.indubindu_refresh_worker_daily_wages(affected_worker_ids, affected_dates);
end;
$$;
