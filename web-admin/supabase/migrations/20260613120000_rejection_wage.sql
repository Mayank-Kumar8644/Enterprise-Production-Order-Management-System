-- Migration: Rejection wage (a single global rate, separate from the 3 per-product-type roles).
--
-- Product ask: when a QC worker REJECTS an item, pay him this amount EXTRA on top of his
-- normal QC pay; when the tailor REWORKS that item, deduct the same amount from him. Unlike
-- the normal pay-once-per-role rule, these fire EVERY time:
--   • QC gets the bonus on every rejecting QC pass (same item or not).
--   • The tailor is penalised on every rework he performs on the item.
--
-- Design (mirrors how cancellation comp already breaks pay-once without touching the normal
-- ledger math): we emit dedicated ledger rows tagged with a new `event_kind`:
--   • 'qc_rejection'   → +rate, worker = the rejecting inspector, dated at that QC pass.
--                        ONLY when the item had a tailor (a real rework loop). Use-stock
--                        rejects route back to inventory-check (no tailor) and earn NO bonus.
--   • 'rework_penalty' → -rate, worker = the tailor on each completed inRework entry.
-- Normal ('stage') rows are unchanged and still obey pay-once-per-role. The daily rollup keeps
-- counting only 'stage' rows as completed items, but sums ALL earnings (so bonuses/penalties
-- move the totals). A tailor's net is allowed to go negative (penalties are uncapped).
--
-- The rate is stored in indubindu_wages_rates under the sentinel item_category = 'rejection'
-- (no role/product split). 0 ⇒ feature off (no adjustment rows emitted).

-- ── (1) Tag column on the ledger ────────────────────────────────────────────
alter table public.indubindu_worker_wage_events
  add column if not exists event_kind text not null default 'stage';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'indubindu_worker_wage_events_event_kind_chk'
  ) then
    alter table public.indubindu_worker_wage_events
      add constraint indubindu_worker_wage_events_event_kind_chk
      check (event_kind in ('stage', 'qc_rejection', 'rework_penalty'));
  end if;
end $$;

-- ── (2) The single rejection rate ──────────────────────────────────────────
create or replace function public.indubindu_rejection_rate()
returns numeric
language sql
stable
as $$
  select coalesce(
    (select rate from public.indubindu_wages_rates where item_category = 'rejection' limit 1),
    0
  )
$$;

-- ── (3) Daily rollup: count only real stage completions, sum all earnings ───
create or replace function public.indubindu_refresh_worker_daily_wages(worker_ids bigint[] default null, work_dates date[] default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if worker_ids is null or work_dates is null then
    delete from public.indubindu_worker_daily_wages
    where worker_id is not null;

    insert into public.indubindu_worker_daily_wages (worker_id, work_date, completed_items, earnings, updated_at)
    select
      worker_id,
      work_date,
      count(*) filter (where coalesce(event_kind, 'stage') = 'stage')::integer as completed_items,
      coalesce(sum(earnings), 0) as earnings,
      now()
    from public.indubindu_worker_wage_events
    group by worker_id, work_date;
    return;
  end if;

  if array_length(worker_ids, 1) is null or array_length(work_dates, 1) is null then
    return;
  end if;

  delete from public.indubindu_worker_daily_wages
  where worker_id = any(worker_ids)
    and work_date = any(work_dates);

  insert into public.indubindu_worker_daily_wages (worker_id, work_date, completed_items, earnings, updated_at)
  select
    worker_id,
    work_date,
    count(*) filter (where coalesce(event_kind, 'stage') = 'stage')::integer as completed_items,
    coalesce(sum(earnings), 0) as earnings,
    now()
  from public.indubindu_worker_wage_events
  where worker_id = any(worker_ids)
    and work_date = any(work_dates)
  group by worker_id, work_date;
end;
$$;

-- ── (4) Per-item rebuild: normal pay-once rows + rejection/rework adjustments ─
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
  rejection_rate numeric := 0;
  has_tailor boolean := false;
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

  -- ── Normal stage events (pay each role once per item; rework stages unpaid) ──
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

    -- Pay each role only once per item (skip a later occurrence of an already-emitted role).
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
    -- "Had a tailor" = an inStitching entry with a numeric worker. Use-stock items that go
    -- straight to QC have none, so their rejections (which route to inventory-check, not a
    -- rework loop) earn the QC NO bonus.
    select exists (
      select 1
      from jsonb_array_elements(coalesce(item_row.raw->'stageTimeline', '[]'::jsonb)) e
      where btrim(coalesce(e->>'stage', '')) = 'inStitching'
        and btrim(coalesce(e->>'workerId', '')) ~ '^[0-9]+$'
    ) into has_tailor;

    for entry in
      select value
      from jsonb_array_elements(coalesce(item_row.raw->'stageTimeline', '[]'::jsonb))
    loop
      stage_name := btrim(coalesce(entry->>'stage', ''));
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

      parsed_worker_id := worker_id_text::bigint;
      work_date_value := (completed_at_value at time zone 'Asia/Kolkata')::date;

      -- QC rejection bonus: a rejecting QC pass (qcApproved = false), only if the item had a tailor.
      if stage_name = 'inQualityCheck'
         and has_tailor
         and lower(coalesce(entry->>'qcApproved', '')) = 'false' then
        insert into public.indubindu_worker_wage_events (
          id, item_id, order_id, order_number, worker_id, worker_name, stage, wage_role,
          product_type, rate, earnings, completed_at, work_date, event_kind, updated_at
        )
        values (
          md5(item_row.id || '|' || parsed_worker_id || '|qcRejectionBonus|' || completed_at_value::text),
          item_row.id, item_row.order_id, item_row.order_number, parsed_worker_id,
          nullif(btrim(coalesce(entry->>'workerName', '')), ''),
          'qcRejectionBonus', 'qc', product_type_name, rejection_rate, rejection_rate,
          completed_at_value, work_date_value, 'qc_rejection', now()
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

      -- Rework penalty: the tailor is docked for every rework he completes on the item.
      if stage_name = 'inRework' then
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
