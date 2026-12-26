-- Admin group plans overview (v564 BIG) + Home group
-- plans kind filter (v564 SMALL). Aggregate counts by
-- kind across group plans and clubs, Admin-only, never
-- public; each kind follows its own feature toggle and
-- no titles, places or note text are read. The Home
-- filter is applied on the device; only counts of picks
-- are recorded. Lifetime counters only grow. Labels
-- mirror HOME.groupPlans (kinds, filter, adminOverview).

insert into public.site_settings (key, value) values
  ('admin_group_plans_overview_enabled', 'true'),
  ('home_group_plans_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('admin_group_plans_overview_views', 0),
  ('home_group_plans_filter_uses', 0),
  ('home_group_plans_filter_kind_picks', 0),
  ('home_group_plans_filter_all_picks', 0)
on conflict (stat_key) do nothing;

create or replace function
  public.admin_group_plans_overview_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'admin_group_plans_overview_enabled'
      and value = 'false');
$$;
revoke all on function
  public.admin_group_plans_overview_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_group_plans_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_group_plans_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_group_plans_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_group_plans_filter_enabled()
  from public, anon, authenticated;

-- Admin-only aggregate overview: counts by kind only.
create or replace function public.admin_group_plans_overview()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_by_kind jsonb;
  v_total bigint; v_active bigint; v_upcoming bigint;
  v_members bigint; v_items bigint; v_notes bigint;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not public.admin_group_plans_overview_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  with kinds as (
    select 'hangout' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null and (hangout_date is null or hangout_date >= v_today)) as upcoming,
      (select count(*) from public.people_hangout_members) as members,
      (select count(*) from public.people_hangout_items) as items,
      (select count(*) from public.people_hangout_notes) as notes
      from public.people_hangouts
     where public.people_hangout_enabled()
    union all
    select 'meal' as kind, count(*) as total,
      count(*) filter (where cancelled_at is null) as active,
      count(*) filter (where cancelled_at is null and (plan_date is null or plan_date >= v_today)) as upcoming,
      (select count(*) from public.mess_group_meal_members) as members,
      0 as items,
      (select count(*) from public.mess_group_meal_notes) as notes
      from public.mess_group_meal_plans
     where public.mess_group_meal_plan_enabled()
    union all
    select 'wash' as kind, count(*) as total,
      count(*) filter (where cancelled_at is null) as active,
      count(*) filter (where cancelled_at is null and (plan_date is null or plan_date >= v_today)) as upcoming,
      (select count(*) from public.laundry_group_wash_members) as members,
      0 as items,
      (select count(*) from public.laundry_group_wash_notes) as notes
      from public.laundry_group_wash_plans
     where public.laundry_group_wash_enabled()
    union all
    select 'trip' as kind, count(*) as total,
      count(*) filter (where cancelled_at is null) as active,
      count(*) filter (where cancelled_at is null and (trip_date is null or trip_date >= v_today)) as upcoming,
      (select count(*) from public.bus_group_trip_members) as members,
      0 as items,
      (select count(*) from public.bus_group_trip_notes) as notes
      from public.bus_group_trips
     where public.bus_group_trip_board_enabled()
    union all
    select 'datePlan' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null and (plan_date is null or plan_date >= v_today)) as upcoming,
      (select count(*) from public.dates_group_plan_members) as members,
      (select count(*) from public.dates_group_plan_items) as items,
      (select count(*) from public.dates_group_plan_notes) as notes
      from public.dates_group_plans
     where public.dates_group_plan_enabled()
    union all
    select 'crew' as kind, count(*) as total,
      count(*) filter (where cancelled_at is null) as active,
      count(*) filter (where cancelled_at is null and (event_date is null or event_date >= v_today)) as upcoming,
      (select count(*) from public.club_event_crew_members) as members,
      (select count(*) from public.club_event_crew_tasks) as items,
      (select count(*) from public.club_event_crew_notes) as notes
      from public.club_event_crews
     where public.clubs_event_crew_enabled()
    union all
    select 'prep' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null and (target_date is null or target_date >= v_today)) as upcoming,
      (select count(*) from public.placement_prep_circle_members) as members,
      (select count(*) from public.placement_prep_circle_items) as items,
      (select count(*) from public.placement_prep_circle_notes) as notes
      from public.placement_prep_circles
     where public.placements_prep_circle_enabled()
    union all
    select 'search' as kind, count(*) as total,
      count(*) filter (where closed_at is null and found_at is null) as active,
      count(*) filter (where closed_at is null and found_at is null) as upcoming,
      (select count(*) from public.lost_found_search_party_members) as members,
      (select count(*) from public.lost_found_search_party_places) as items,
      (select count(*) from public.lost_found_search_party_notes) as notes
      from public.lost_found_search_parties
     where public.lost_found_search_party_enabled()
    union all
    select 'listening' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null) as upcoming,
      (select count(*) from public.jam_listening_club_members) as members,
      (select count(*) from public.jam_listening_club_logs) as items,
      (select count(*) from public.jam_listening_club_notes) as notes
      from public.jam_listening_clubs
     where public.jam_listening_club_enabled()
    union all
    select 'revision' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null) as upcoming,
      (select count(*) from public.revision_club_members) as members,
      (select count(*) from public.revision_club_sessions) as items,
      (select count(*) from public.revision_club_posts) as notes
      from public.revision_clubs
     where public.revision_club_enabled()
    union all
    select 'practice' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null) as upcoming,
      (select count(*) from public.coding_practice_club_members) as members,
      (select count(*) from public.coding_practice_club_solved) as items,
      (select count(*) from public.coding_practice_club_posts) as notes
      from public.coding_practice_clubs
     where public.coding_practice_club_enabled()
    union all
    select 'play' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null) as upcoming,
      (select count(*) from public.games_play_club_members) as members,
      (select count(*) from public.games_play_club_plays) as items,
      (select count(*) from public.games_play_club_posts) as notes
      from public.games_play_clubs
     where public.games_play_club_enabled()
    union all
    select 'savings' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null and (target_date is null or target_date >= v_today)) as upcoming,
      (select count(*) from public.split_savings_club_members) as members,
      (select count(*) from public.split_savings_club_contributions) as items,
      (select count(*) from public.split_savings_club_notes) as notes
      from public.split_savings_clubs
     where public.split_savings_club_enabled()
    union all
    select 'planBoard' as kind, count(*) as total,
      count(*) filter (where closed_at is null) as active,
      count(*) filter (where closed_at is null and (plan_date is null or plan_date >= v_today)) as upcoming,
      (select count(*) from public.message_group_plan_boards b join public.conversation_members m on m.conversation_id = b.conversation_id) as members,
      (select count(*) from public.message_group_plan_board_items) as items,
      (select count(*) from public.message_group_plan_board_notes) as notes
      from public.message_group_plan_boards
     where public.message_group_plan_board_enabled()
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'kind', kind, 'total', total, 'active', active,
      'upcoming', upcoming, 'members', members,
      'items', items, 'notes', notes) order by kind),
      '[]'::jsonb),
    coalesce(sum(total), 0), coalesce(sum(active), 0),
    coalesce(sum(upcoming), 0), coalesce(sum(members), 0),
    coalesce(sum(items), 0), coalesce(sum(notes), 0)
    into v_by_kind, v_total, v_active, v_upcoming,
      v_members, v_items, v_notes
    from kinds;
  perform public.bump_lifetime_stat(
    'admin_group_plans_overview_views');
  perform public.bump_daily_stat(
    'admin_group_plans_overview_views');
  return jsonb_build_object('enabled', true,
    'byKind', v_by_kind,
    'groupPlansOverviewTotal', v_total,
    'groupPlansOverviewActive', v_active,
    'groupPlansOverviewUpcoming', v_upcoming,
    'groupPlansOverviewMembers', v_members,
    'groupPlansOverviewItems', v_items,
    'groupPlansOverviewNotes', v_notes,
    'groupPlansOverviewViews', public.lifetime_stat(
      'admin_group_plans_overview_views'),
    'groupPlansOverviewViewsToday', public.daily_stat(
      'admin_group_plans_overview_views'));
end;
$$;
revoke all on function public.admin_group_plans_overview()
  from public, anon;
grant execute on function public.admin_group_plans_overview()
  to authenticated;

-- Filter pick: signed-in, kind must be a central kind or
-- 'all'; count-only, never titles.
create or replace function
  public.record_home_group_plans_filter(p_kind text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.home_group_plans_filter_enabled()
      or p_kind is null
      or p_kind not in ('all', 'hangout', 'meal', 'wash', 'trip', 'datePlan', 'crew', 'prep', 'search', 'listening', 'revision', 'practice', 'play', 'savings', 'planBoard') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'home_group_plans_filter_uses');
  perform public.bump_daily_stat(
    'home_group_plans_filter_uses');
  perform public.bump_lifetime_stat(case when p_kind = 'all'
    then 'home_group_plans_filter_all_picks'
    else 'home_group_plans_filter_kind_picks' end);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_home_group_plans_filter(text)
  from public, anon;
grant execute on function
  public.record_home_group_plans_filter(text)
  to authenticated;

create or replace function
  public.admin_home_group_plans_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlansFilterUses', public.lifetime_stat(
      'home_group_plans_filter_uses'),
    'groupPlansFilterUsesToday', public.daily_stat(
      'home_group_plans_filter_uses'),
    'groupPlansFilterKindPicks', public.lifetime_stat(
      'home_group_plans_filter_kind_picks'),
    'groupPlansFilterAllPicks', public.lifetime_stat(
      'home_group_plans_filter_all_picks'));
end;
$$;
revoke all on function
  public.admin_home_group_plans_filter_stats()
  from public, anon;
grant execute on function
  public.admin_home_group_plans_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
