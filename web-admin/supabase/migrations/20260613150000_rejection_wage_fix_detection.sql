-- Migration: fix QC rejection-bonus detection.
--
-- 20260613120000 detected a rejecting QC pass via the per-entry `qcApproved` flag. But that flag is
-- only stamped by the web QC action — the mobile QC flow (how QC actually happens) does NOT write it,
-- so in live data only 6 of 70 inQualityCheck entries carry it and ZERO qc_rejection bonus rows were
-- ever produced. (The rework penalty was fine — it keys on `inRework`.)
--
-- Robust signal instead: a rejection that routes to rework is an `inQualityCheck` entry FOLLOWED by a
-- `readyForRework` entry (approve → readyForShipping; no-tailor stock reject → confirmed). So we walk
-- the timeline in order, remember the most recent inQualityCheck (worker + completedAt), and when we
-- hit a `readyForRework` we credit that inspector the bonus (dated at the QC pass). This needs no
-- `qcApproved`, fires the moment QC rejects (before the tailor reworks), and naturally pays every
-- rejection (each inQualityCheck→readyForRework pair) while excluding stock rejects (→ confirmed, no
-- readyForRework). The rework penalty (one per completed `inRework`) is unchanged.

create or replace function public.indubindu_rebuild_worker_wage_events_for_item(p_item_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item_row public.indubindu_order_items%rowtype;
  timeline jsonb;
  arr_len integer;
  i integer;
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
  rejection_rate numeric := 0;
  last_qc_worker bigint := null;
  last_qc_completed timestamptz := null;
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

  product_type_name := coalesce(nullif(item_row.product_type, ''), nullif(item_row.raw->>'productType', ''), '__misc__');
  timeline := coalesce(item_row.raw->'stageTimeline', '[]'::jsonb);
  arr_len := jsonb_array_length(timeline);

  -- ── Normal stage events (pay each role once per item; rework stages unpaid) ──
  for i in 0 .. arr_len - 1 loop
    entry := timeline->i;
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

    if role_name = any(seen_roles) then
      continue;
    end if;
    seen_roles := array_append(seen_roles, role_name);

    parsed_worker_id := worker_id_text::bigint;
    rate_value := public.indubindu_wage_rate_for(role_name, product_type_name);
    work_date_value := (completed_at_value at time zone 'Asia/Kolkata')::date;

    insert into public.indubindu_worker_wage_events (
      id, item_id, order_id, order_number, worker_id, worker_name, stage, wage_role,
      product_type, rate, earnings, completed_at, work_date, event_kind, updated_at
    )
    values (
      md5(item_row.id || '|' || parsed_worker_id || '|' || stage_name || '|' || completed_at_value::text),
      item_row.id, item_row.order_id, item_row.order_number, parsed_worker_id,
      nullif(btrim(coalesce(entry->>'workerName', '')), ''),
      stage_name, role_name, product_type_name, rate_value, rate_value,
      completed_at_value, work_date_value, 'stage', now()
    )
    on conflict (id) do update
      set worker_name = excluded.worker_name,
          product_type = excluded.product_type,
          rate = excluded.rate,
          earnings = excluded.earnings,
          event_kind = excluded.event_kind,
          updated_at = now();

    affected_worker_ids := array_append(affected_worker_ids, parsed_worker_id);
    affected_dates := array_append(affected_dates, work_date_value);
  end loop;

  -- ── Rejection bonus / rework penalty (every occurrence; never pay-once) ──────
  rejection_rate := public.indubindu_rejection_rate();
  if rejection_rate <> 0 then
    last_qc_worker := null;
    last_qc_completed := null;

    for i in 0 .. arr_len - 1 loop
      entry := timeline->i;
      stage_name := btrim(coalesce(entry->>'stage', ''));
      worker_id_text := btrim(coalesce(entry->>'workerId', ''));

      begin
        completed_at_value := nullif(btrim(coalesce(entry->>'completedAt', '')), '')::timestamptz;
      exception when others then
        completed_at_value := null;
      end;

      -- Remember the most recent QC pass (its inspector + time) for pairing with a rework.
      if stage_name = 'inQualityCheck' and worker_id_text ~ '^[0-9]+$' and completed_at_value is not null then
        last_qc_worker := worker_id_text::bigint;
        last_qc_completed := completed_at_value;

      -- A readyForRework right after a QC pass ⇒ that pass was a rejection → bonus to its inspector.
      -- (Approve → readyForShipping; stock reject → confirmed; neither reaches here.)
      elsif stage_name = 'readyForRework' and last_qc_worker is not null then
        work_date_value := (last_qc_completed at time zone 'Asia/Kolkata')::date;
        insert into public.indubindu_worker_wage_events (
          id, item_id, order_id, order_number, worker_id, worker_name, stage, wage_role,
          product_type, rate, earnings, completed_at, work_date, event_kind, updated_at
        )
        values (
          md5(item_row.id || '|' || last_qc_worker || '|qcRejectionBonus|' || last_qc_completed::text),
          item_row.id, item_row.order_id, item_row.order_number, last_qc_worker,
          null, 'qcRejectionBonus', 'qc', product_type_name, rejection_rate, rejection_rate,
          last_qc_completed, work_date_value, 'qc_rejection', now()
        )
        on conflict (id) do update
          set rate = excluded.rate,
              earnings = excluded.earnings,
              event_kind = excluded.event_kind,
              updated_at = now();

        affected_worker_ids := array_append(affected_worker_ids, last_qc_worker);
        affected_dates := array_append(affected_dates, work_date_value);
        last_qc_worker := null;  -- consume; the next rework pairs with the next QC pass
      end if;

      -- Rework penalty: the tailor is docked for every rework he completes on the item.
      if stage_name = 'inRework' and worker_id_text ~ '^[0-9]+$' and completed_at_value is not null then
        parsed_worker_id := worker_id_text::bigint;
        work_date_value := (completed_at_value at time zone 'Asia/Kolkata')::date;
        insert into public.indubindu_worker_wage_events (
          id, item_id, order_id, order_number, worker_id, worker_name, stage, wage_role,
          product_type, rate, earnings, completed_at, work_date, event_kind, updated_at
        )
        values (
          md5(item_row.id || '|' || parsed_worker_id || '|reworkPenalty|' || completed_at_value::text),
          item_row.id, item_row.order_id, item_row.order_number, parsed_worker_id,
          nullif(btrim(coalesce(entry->>'workerName', '')), ''),
          'reworkPenalty', 'stitching', product_type_name, rejection_rate, -rejection_rate,
          completed_at_value, work_date_value, 'rework_penalty', now()
        )
        on conflict (id) do update
          set worker_name = excluded.worker_name,
              rate = excluded.rate,
              earnings = excluded.earnings,
              event_kind = excluded.event_kind,
              updated_at = now();

        affected_worker_ids := array_append(affected_worker_ids, parsed_worker_id);
        affected_dates := array_append(affected_dates, work_date_value);
      end if;
    end loop;
  end if;

  select coalesce(array_agg(distinct value), array[]::bigint[])
    into affected_worker_ids
    from unnest(affected_worker_ids) as value;

  select coalesce(array_agg(distinct value), array[]::date[])
    into affected_dates
    from unnest(affected_dates) as value;

  perform public.indubindu_refresh_worker_daily_wages(affected_worker_ids, affected_dates);
end;
$$;
