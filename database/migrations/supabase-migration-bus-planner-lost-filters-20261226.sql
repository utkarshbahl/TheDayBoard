-- Bus trip planner (v411 BIG) + Lost & Found category/status
-- filters (v411 SMALL). Both pages are public, so the record RPCs
-- are callable by anon and authenticated users; they only bump
-- counters (no stops, no filter choice, no personal data) and are
-- blocked when the Admin toggle is off. Lifetime totals never drop.

insert into public.site_settings (key, value) values
  ('bus_planner_enabled', 'true'),
  ('lost_found_filters_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.bus_planner_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
create table if not exists public.lost_found_filter_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.bus_planner_daily enable row level security;
revoke all on public.bus_planner_daily from public, anon, authenticated;
alter table public.lost_found_filter_daily enable row level security;
revoke all on public.lost_found_filter_daily from public, anon, authenticated;

create or replace function public.record_bus_trip_plan()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'bus_planner_enabled' and value = 'false') then
    raise exception 'Bus trip planner is currently turned off';
  end if;
  insert into public.bus_planner_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.bus_planner_daily.uses + 1;
  perform public.bump_lifetime_stat('bus_trip_plans');
end;
$$;
revoke all on function public.record_bus_trip_plan() from public;
grant execute on function public.record_bus_trip_plan()
  to anon, authenticated;

create or replace function public.admin_bus_planner_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busTripPlans', public.lifetime_stat('bus_trip_plans'),
    'busTripPlansToday', coalesce((select uses
      from public.bus_planner_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_bus_planner_stats()
  from public, anon;
grant execute on function public.admin_bus_planner_stats()
  to authenticated;

create or replace function public.record_lost_found_filter()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'lost_found_filters_enabled'
               and value = 'false') then
    raise exception 'Lost & Found filters are currently turned off';
  end if;
  insert into public.lost_found_filter_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.lost_found_filter_daily.uses + 1;
  perform public.bump_lifetime_stat('lost_found_filter_uses');
end;
$$;
revoke all on function public.record_lost_found_filter() from public;
grant execute on function public.record_lost_found_filter()
  to anon, authenticated;

create or replace function public.admin_lost_found_filter_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundFilterUses',
      public.lifetime_stat('lost_found_filter_uses'),
    'lostFoundFilterUsesToday', coalesce((select uses
      from public.lost_found_filter_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_lost_found_filter_stats()
  from public, anon;
grant execute on function public.admin_lost_found_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
