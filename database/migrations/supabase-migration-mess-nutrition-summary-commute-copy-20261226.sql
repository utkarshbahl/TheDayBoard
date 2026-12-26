-- Mess nutrition-ish picks summary (v512 BIG) + Bus copy commute
-- planner (v512 SMALL). The summary groups a person's own meal
-- picks on their device from dish names; only a count of summaries
-- shown and picks in them is recorded, never the picks. Copying
-- the weekly commute is clipboard-only on the device; only a count
-- of real copies and routes in them is recorded, never the routes.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('mess_nutrition_summary_enabled', 'true'),
  ('bus_commute_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('mess_nutrition_summary_views', 0),
  ('mess_nutrition_summary_picks', 0),
  ('bus_commute_copies', 0),
  ('bus_commute_copy_routes', 0)
on conflict (stat_key) do nothing;

-- Count only; picks never leave the device. Needs the summary,
-- the meal planner and favourite dishes on.
create or replace function public.record_mess_nutrition_summary_view(
  p_picks int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_picks int := greatest(0, least(coalesce(p_picks, 0), 60));
begin
  if v_me is null or v_picks = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('mess_nutrition_summary_enabled',
                           'mess_meal_planner_enabled',
                           'mess_favourites_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('mess_nutrition_summary_views');
  perform public.bump_daily_stat('mess_nutrition_summary_views');
  perform public.bump_lifetime_stat(
    'mess_nutrition_summary_picks', v_picks);
end;
$$;
revoke all on function public.record_mess_nutrition_summary_view(int)
  from public, anon;
grant execute on function public.record_mess_nutrition_summary_view(int)
  to authenticated;

create or replace function public.admin_mess_nutrition_summary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'messNutritionSummaryViews',
      public.lifetime_stat('mess_nutrition_summary_views'),
    'messNutritionSummaryViewsToday',
      public.daily_stat('mess_nutrition_summary_views'),
    'messNutritionSummaryPicks',
      public.lifetime_stat('mess_nutrition_summary_picks'));
end; $$;
revoke all on function public.admin_mess_nutrition_summary_stats()
  from public, anon;
grant execute on function public.admin_mess_nutrition_summary_stats()
  to authenticated;

-- Count only; routes never leave the device. Needs copy, the
-- weekly commute planner and saved trips on.
create or replace function public.record_bus_commute_copy(
  p_routes int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_routes int := greatest(0, least(coalesce(p_routes, 0), 20));
begin
  if v_me is null or v_routes = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('bus_commute_copy_enabled',
                           'bus_commute_planner_enabled',
                           'bus_saved_trips_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('bus_commute_copies');
  perform public.bump_daily_stat('bus_commute_copies');
  perform public.bump_lifetime_stat(
    'bus_commute_copy_routes', v_routes);
end;
$$;
revoke all on function public.record_bus_commute_copy(int)
  from public, anon;
grant execute on function public.record_bus_commute_copy(int)
  to authenticated;

create or replace function public.admin_bus_commute_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busCommuteCopies',
      public.lifetime_stat('bus_commute_copies'),
    'busCommuteCopiesToday',
      public.daily_stat('bus_commute_copies'),
    'busCommuteCopyRoutes',
      public.lifetime_stat('bus_commute_copy_routes'));
end; $$;
revoke all on function public.admin_bus_commute_copy_stats()
  from public, anon;
grant execute on function public.admin_bus_commute_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
