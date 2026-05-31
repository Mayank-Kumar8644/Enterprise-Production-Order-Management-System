create table if not exists public.indubindu_dashboard_refresh_signals (
  id text primary key,
  version bigint not null default 0,
  reason text,
  updated_at timestamptz not null default now()
);

insert into public.indubindu_dashboard_refresh_signals (id, version, reason, updated_at)
values ('global', 1, 'initialized', now())
on conflict (id) do nothing;

alter table public.indubindu_dashboard_refresh_signals replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.indubindu_dashboard_refresh_signals;
    exception
      when duplicate_object then null;
      when others then null;
    end;
  end if;
end;
$$;
