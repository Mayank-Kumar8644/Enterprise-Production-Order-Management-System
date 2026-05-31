create table if not exists public.indubindu_worker_wage_events (
  id text primary key,
  item_id text not null,
  order_id text,
  order_number text,
  worker_id bigint not null,
  worker_name text,
  stage text not null,
  wage_role text not null check (wage_role in ('stitching', 'cutting', 'qc')),
  product_type text not null default '__misc__',
  rate numeric not null default 0,
  earnings numeric not null default 0,
  completed_at timestamptz not null,
  work_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists indubindu_worker_wage_events_worker_date_idx
  on public.indubindu_worker_wage_events (worker_id, work_date desc);

create index if not exists indubindu_worker_wage_events_item_idx
  on public.indubindu_worker_wage_events (item_id);

create table if not exists public.indubindu_worker_daily_wages (
  worker_id bigint not null,
  work_date date not null,
  completed_items integer not null default 0,
  earnings numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (worker_id, work_date)
);

create index if not exists indubindu_worker_daily_wages_date_idx
  on public.indubindu_worker_daily_wages (work_date desc);

create or replace function public.indubindu_wage_role_for_stage(stage_name text)
returns text
language sql
immutable
as $$
  select case
    when lower(coalesce(stage_name, '')) like '%cutting%' then 'cutting'
    when lower(coalesce(stage_name, '')) like '%stitching%' then 'stitching'
    when lower(coalesce(stage_name, '')) like '%qualitycheck%'
      or lower(coalesce(stage_name, '')) like '%qc%' then 'qc'
    else null
  end
$$;

create or replace function public.indubindu_wage_rate_for(role_name text, product_type_name text)
returns numeric
language sql
stable
as $$
  select coalesce(
    (
      select rate
      from public.indubindu_wages_rates
      where item_category = role_name || '__' || coalesce(nullif(product_type_name, ''), '__misc__')
      limit 1
    ),
    (
      select rate
      from public.indubindu_wages_rates
      where item_category = role_name || '____misc__'
      limit 1
    ),
    0
  )
$$;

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
      count(*)::integer as completed_items,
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
    count(*)::integer as completed_items,
    coalesce(sum(earnings), 0) as earnings,
    now()
  from public.indubindu_worker_wage_events
  where worker_id = any(worker_ids)
    and work_date = any(work_dates)
  group by worker_id, work_date;
end;
$$;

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

create or replace function public.indubindu_rebuild_worker_wages()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item_record record;
  rebuilt_count integer := 0;
begin
  truncate table public.indubindu_worker_wage_events;
  truncate table public.indubindu_worker_daily_wages;

  for item_record in select id from public.indubindu_order_items loop
    perform public.indubindu_rebuild_worker_wage_events_for_item(item_record.id);
    rebuilt_count := rebuilt_count + 1;
  end loop;

  perform public.indubindu_refresh_worker_daily_wages();

  return jsonb_build_object(
    'rebuiltItems', rebuilt_count,
    'rebuiltAt', now()
  );
end;
$$;

create or replace function public.indubindu_order_items_wage_sync_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.indubindu_rebuild_worker_wage_events_for_item(new.id);
  return new;
end;
$$;

drop trigger if exists indubindu_order_items_wage_sync on public.indubindu_order_items;
create trigger indubindu_order_items_wage_sync
after insert or update of raw, workflow_status, product_type
on public.indubindu_order_items
for each row
execute function public.indubindu_order_items_wage_sync_trigger();
