-- Bus weekly commute planner (v511 BIG) + People copy coding
-- match (v511 SMALL). The commute panel summarises a person's
-- own saved routes (kept on their device) against the public
-- schedule; only a count of views and routes in them is
-- recorded, never the routes. Copying coding matches is
-- clipboard-only on the device; only a count of real copies
-- and matches in them is recorded, never who matched or the
-- topics. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('bus_commute_planner_enabled', 'true'),
  ('people_coding_match_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_commute_planner_views', 0),
  ('bus_commute_planner_routes', 0),
  ('people_coding_match_copies', 0),
  ('people_coding_match_copy_matches', 0)
on conflict (stat_key) do nothing;

-- Count only; routes never leave the device. Needs the weekly
-- commute planner and saved trips on.
create or replace function public.record_bus_commute_planner_view(
  p_routes int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_routes int := greatest(0, least(coalesce(p_routes, 0), 20));
begin
  if v_me is null or v_routes = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('bus_commute_planner_enabled',
                           'bus_saved_trips_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('bus_commute_planner_views');
  perform public.bump_daily_stat('bus_commute_planner_views');
  perform public.bump_lifetime_stat(
    'bus_commute_planner_routes', v_routes);
end;
$$;
revoke all on function public.record_bus_commute_planner_view(int)
  from public, anon;
grant execute on function public.record_bus_commute_planner_view(int)
  to authenticated;

create or replace function public.admin_bus_commute_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busCommutePlannerViews',
      public.lifetime_stat('bus_commute_planner_views'),
    'busCommutePlannerViewsToday',
      public.daily_stat('bus_commute_planner_views'),
    'busCommutePlannerRoutes',
      public.lifetime_stat('bus_commute_planner_routes'));
end; $$;
revoke all on function public.admin_bus_commute_planner_stats()
  from public, anon;
grant execute on function public.admin_bus_commute_planner_stats()
  to authenticated;

-- Count only; matches and topics never leave the device.
-- Needs copy and coding match on, and the caller opted in.
create or replace function public.record_people_coding_match_copy(
  p_matches int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_matches int := greatest(0, least(coalesce(p_matches, 0), 200));
begin
  if v_me is null or v_matches = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('people_coding_match_copy_enabled',
                           'people_coding_match_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.people_coding_match_profiles g
     where g.user_id = v_me and g.opt_in)
  then
    return;
  end if;
  perform public.bump_lifetime_stat('people_coding_match_copies');
  perform public.bump_daily_stat('people_coding_match_copies');
  perform public.bump_lifetime_stat(
    'people_coding_match_copy_matches', v_matches);
end;
$$;
revoke all on function public.record_people_coding_match_copy(int)
  from public, anon;
grant execute on function public.record_people_coding_match_copy(int)
  to authenticated;

create or replace function public.admin_people_coding_match_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'peopleCodingMatchCopies',
      public.lifetime_stat('people_coding_match_copies'),
    'peopleCodingMatchCopiesToday',
      public.daily_stat('people_coding_match_copies'),
    'peopleCodingMatchCopyMatches',
      public.lifetime_stat('people_coding_match_copy_matches'));
end; $$;
revoke all on function
  public.admin_people_coding_match_copy_stats()
  from public, anon;
grant execute on function
  public.admin_people_coding_match_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
