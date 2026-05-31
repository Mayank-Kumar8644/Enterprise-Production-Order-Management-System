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
