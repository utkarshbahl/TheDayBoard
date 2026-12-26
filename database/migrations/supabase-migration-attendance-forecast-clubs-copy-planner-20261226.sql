-- Academics attendance forecast planner (v493 BIG) + Clubs copy
-- club planner (v493 SMALL). The forecast plan is private to each
-- person: their own target percent and classes left per subject,
-- used with their own attendance counts on the page; nobody else
-- sees it. Planner copies are clipboard-only on the device; only
-- a count is recorded, never the planner. Lifetime counters only
-- grow.

insert into public.site_settings (key, value) values
  ('attendance_forecast_enabled', 'true'),
  ('clubs_copy_planner_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('attendance_forecast_saves', 0),
  ('clubs_planner_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.attendance_forecast_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  target_percent int not null check (target_percent between 50 and 100),
  remaining_classes int not null check (remaining_classes between 0 and 500),
  updated_at timestamptz not null default now()
);
alter table public.attendance_forecast_plans enable row level security;
revoke all on public.attendance_forecast_plans
  from public, anon, authenticated;

create or replace function public.my_attendance_forecast()
returns table (target_percent int, remaining_classes int)
language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return query
    select p.target_percent, p.remaining_classes
      from public.attendance_forecast_plans p
     where p.user_id = v_me;
end; $$;
revoke all on function public.my_attendance_forecast() from public, anon;
grant execute on function public.my_attendance_forecast() to authenticated;

create or replace function public.save_attendance_forecast(
  p_target_percent int, p_remaining_classes int)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if p_target_percent is null or p_target_percent < 50
     or p_target_percent > 100
     or p_remaining_classes is null or p_remaining_classes < 0
     or p_remaining_classes > 500 then
    raise exception 'That plan could not be saved';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('attendance_enabled',
                           'attendance_forecast_enabled')
               and value = 'false') then
    raise exception 'Attendance forecast is currently turned off';
  end if;
  insert into public.attendance_forecast_plans
    (user_id, target_percent, remaining_classes)
  values (v_me, p_target_percent, p_remaining_classes)
  on conflict (user_id)
  do update set target_percent = excluded.target_percent,
                remaining_classes = excluded.remaining_classes,
                updated_at = now();
  perform public.bump_lifetime_stat('attendance_forecast_saves');
  perform public.bump_daily_stat('attendance_forecast_saves');
end; $$;
revoke all on function public.save_attendance_forecast(int, int)
  from public, anon;
grant execute on function public.save_attendance_forecast(int, int)
  to authenticated;

create or replace function public.delete_attendance_forecast()
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  -- Clearing stays allowed even when turned off, so a saved
  -- plan can always be cleared by its owner.
  delete from public.attendance_forecast_plans where user_id = v_me;
end; $$;
revoke all on function public.delete_attendance_forecast()
  from public, anon;
grant execute on function public.delete_attendance_forecast()
  to authenticated;

create or replace function public.admin_attendance_forecast_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'attendanceForecastPeople', (select count(*)
      from public.attendance_forecast_plans),
    'attendanceForecastSaves',
      public.lifetime_stat('attendance_forecast_saves'),
    'attendanceForecastSavesToday',
      public.daily_stat('attendance_forecast_saves'));
end; $$;
revoke all on function public.admin_attendance_forecast_stats()
  from public, anon;
grant execute on function public.admin_attendance_forecast_stats()
  to authenticated;

create or replace function public.record_clubs_copy_planner()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_interest_enabled',
                           'clubs_planner_enabled',
                           'clubs_copy_planner_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('clubs_planner_copies');
  perform public.bump_daily_stat('clubs_planner_copies');
end; $$;
revoke all on function public.record_clubs_copy_planner()
  from public, anon;
grant execute on function public.record_clubs_copy_planner()
  to authenticated;

create or replace function public.admin_clubs_copy_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'clubsPlannerCopies',
      public.lifetime_stat('clubs_planner_copies'),
    'clubsPlannerCopiesToday',
      public.daily_stat('clubs_planner_copies'));
end; $$;
revoke all on function public.admin_clubs_copy_planner_stats()
  from public, anon;
grant execute on function public.admin_clubs_copy_planner_stats()
  to authenticated;

notify pgrst, 'reload schema';
