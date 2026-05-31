create or replace function public.indubindu_order_search_recent_cutoff(
  p_window_months integer default 2
)
returns timestamptz
language sql
stable
as $$
  select (
    date_trunc('month', now() at time zone 'Asia/Kolkata')
      - make_interval(months => greatest(coalesce(p_window_months, 2), 1) - 1)
  ) at time zone 'Asia/Kolkata';
$$;
