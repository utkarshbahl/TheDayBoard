-- Profile group plans recap (v563 BIG) + Profile copy
-- group summary (v563 SMALL). One private Your group
-- summary panel on Profile: the signed-in person's own
-- active group plans, clubs joined, next upcoming plan
-- and own savings contributions / club session totals
-- across sections, each part following its own feature
-- toggle, member/participant/own-only, no public counts.
-- Copying the summary is clipboard-only; the server
-- records counts from the real summary, never the text.
-- Lifetime counters only grow. Labels mirror
-- PROFILE.groupSummary and HOME.groupPlans.kinds.

insert into public.site_settings (key, value) values
  ('profile_group_summary_enabled', 'true'),
  ('profile_group_summary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('profile_group_summary_views', 0),
  ('profile_group_summary_rows', 0),
  ('profile_group_summary_copies', 0),
  ('profile_group_summary_copy_lines', 0)
on conflict (stat_key) do nothing;

create or replace function public.profile_group_summary_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'profile_group_summary_enabled'
      and value = 'false');
$$;
revoke all on function public.profile_group_summary_enabled()
  from public, anon, authenticated;

create or replace function
  public.profile_group_summary_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.profile_group_summary_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'profile_group_summary_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.profile_group_summary_copy_enabled()
  from public, anon, authenticated;

-- Own summary only: every branch checks membership (or
-- group-chat participation) and that section's own
-- toggle; contribution/session totals are the person's
-- own rows only, each gated by its club toggle.
create or replace function
  public.profile_group_summary_data(p_me uuid)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_active integer;
  v_clubs integer;
  v_by_kind jsonb;
  v_next jsonb;
  v_contrib_count integer;
  v_contrib_amount numeric;
  v_logs integer;
  v_listening integer;
  v_revision integer;
  v_problems integer;
  v_plays integer;
begin
  with plans as (
    select 'hangout' as kind, coalesce(t.title, '') as title,
      coalesce(t.place, '') as subtitle, to_char(t.hangout_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.hangout_time, 'HH24:MI') as plan_time, t.hangout_date as sort_date,
      t.created_at as sort_created
      from public.people_hangouts t
     where public.people_hangout_enabled() and t.closed_at is null and (t.hangout_date is null or t.hangout_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.people_hangout_members m where m.hangout_id = t.id and m.user_id = p_me))
    union all
    select 'meal' as kind, coalesce(t.meal, '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.mess_group_meal_plans t
     where public.mess_group_meal_plan_enabled() and t.cancelled_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.mess_group_meal_members m where m.plan_id = t.id and m.user_id = p_me))
    union all
    select 'wash' as kind, coalesce('', '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.plan_time, 'HH24:MI') as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.laundry_group_wash_plans t
     where public.laundry_group_wash_enabled() and t.cancelled_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.laundry_group_wash_members m where m.plan_id = t.id and m.user_id = p_me))
    union all
    select 'trip' as kind, coalesce(t.route, '') as title,
      coalesce(t.meeting_stop, '') as subtitle, to_char(t.trip_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.trip_time, 'HH24:MI') as plan_time, t.trip_date as sort_date,
      t.created_at as sort_created
      from public.bus_group_trips t
     where public.bus_group_trip_board_enabled() and t.cancelled_at is null and (t.trip_date is null or t.trip_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.bus_group_trip_members m where m.trip_id = t.id and m.user_id = p_me))
    union all
    select 'datePlan' as kind, coalesce(t.title, '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.dates_group_plans t
     where public.dates_group_plan_enabled() and t.closed_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.dates_group_plan_members m where m.plan_id = t.id and m.user_id = p_me))
    union all
    select 'crew' as kind, coalesce(t.title, '') as title,
      coalesce(t.place, '') as subtitle, to_char(t.event_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.event_time, 'HH24:MI') as plan_time, t.event_date as sort_date,
      t.created_at as sort_created
      from public.club_event_crews t
     where public.clubs_event_crew_enabled() and t.cancelled_at is null and (t.event_date is null or t.event_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.club_event_crew_members m where m.crew_id = t.id and m.user_id = p_me))
    union all
    select 'prep' as kind, coalesce(t.company, '') as title,
      coalesce(t.topic, '') as subtitle, to_char(t.target_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.target_date as sort_date,
      t.created_at as sort_created
      from public.placement_prep_circles t
     where public.placements_prep_circle_enabled() and t.closed_at is null and (t.target_date is null or t.target_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.placement_prep_circle_members m where m.circle_id = t.id and m.user_id = p_me))
    union all
    select 'search' as kind, coalesce(t.item, '') as title,
      coalesce(t.last_seen, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.lost_found_search_parties t
     where public.lost_found_search_party_enabled() and t.closed_at is null and t.found_at is null
       and (t.created_by = p_me or exists (select 1 from public.lost_found_search_party_members m where m.party_id = t.id and m.user_id = p_me))
    union all
    select 'listening' as kind, coalesce(t.name, '') as title,
      coalesce('', '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.jam_listening_clubs t
     where public.jam_listening_club_enabled() and t.closed_at is null
       and (t.created_by = p_me or exists (select 1 from public.jam_listening_club_members m where m.club_id = t.id and m.user_id = p_me))
    union all
    select 'revision' as kind, coalesce(t.name, '') as title,
      coalesce(t.subject, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.revision_clubs t
     where public.revision_club_enabled() and t.closed_at is null
       and (t.created_by = p_me or exists (select 1 from public.revision_club_members m where m.club_id = t.id and m.user_id = p_me))
    union all
    select 'practice' as kind, coalesce(t.name, '') as title,
      coalesce(t.topic, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.coding_practice_clubs t
     where public.coding_practice_club_enabled() and t.closed_at is null
       and (t.created_by = p_me or exists (select 1 from public.coding_practice_club_members m where m.club_id = t.id and m.user_id = p_me))
    union all
    select 'play' as kind, coalesce(t.name, '') as title,
      coalesce(t.focus, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.games_play_clubs t
     where public.games_play_club_enabled() and t.closed_at is null
       and (t.created_by = p_me or exists (select 1 from public.games_play_club_members m where m.club_id = t.id and m.user_id = p_me))
    union all
    select 'savings' as kind, coalesce(t.name, '') as title,
      coalesce('', '') as subtitle, to_char(t.target_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.target_date as sort_date,
      t.created_at as sort_created
      from public.split_savings_clubs t
     where public.split_savings_club_enabled() and t.closed_at is null and (t.target_date is null or t.target_date >= v_today)
       and (t.created_by = p_me or exists (select 1 from public.split_savings_club_members m where m.club_id = t.id and m.user_id = p_me))
    union all
    select 'planBoard' as kind, t.title as title,
      t.place as subtitle,
      to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.message_group_plan_boards t
     where public.message_group_plan_board_enabled()
       and t.closed_at is null and t.plan_date >= v_today
       and public.is_group_plan_participant(t.conversation_id, p_me)
  )
  select count(*),
    count(*) filter (where kind in
      ('listening', 'revision', 'practice', 'play',
       'savings')),
    coalesce((select jsonb_agg(jsonb_build_object(
        'kind', k.kind, 'count', k.n) order by k.kind)
      from (select kind, count(*) as n from plans
        group by kind) k), '[]'::jsonb),
    (select jsonb_build_object('kind', n.kind,
        'title', n.title, 'subtitle', n.subtitle,
        'date', n.plan_date, 'time', n.plan_time)
       from plans n where n.sort_date is not null
      order by n.sort_date, n.plan_time nulls last,
        n.sort_created limit 1)
    into v_active, v_clubs, v_by_kind, v_next
    from plans;
  select case when public.split_savings_club_enabled()
      then count(*) else 0 end,
    case when public.split_savings_club_enabled()
      then coalesce(sum(amount), 0) else 0 end
    into v_contrib_count, v_contrib_amount
    from public.split_savings_club_contributions
   where user_id = p_me;
  select
    (case when public.jam_listening_club_enabled()
       then (select count(*) from
         public.jam_listening_club_logs
        where user_id = p_me) else 0 end)
    + (case when public.revision_club_enabled()
       then (select count(*) from
         public.revision_club_sessions
        where user_id = p_me) else 0 end)
    + (case when public.coding_practice_club_enabled()
       then (select count(*) from
         public.coding_practice_club_solved
        where user_id = p_me) else 0 end)
    + (case when public.games_play_club_enabled()
       then (select count(*) from
         public.games_play_club_plays
        where user_id = p_me) else 0 end),
    case when public.jam_listening_club_enabled()
      then coalesce((select sum(minutes) from
        public.jam_listening_club_logs
       where user_id = p_me), 0) else 0 end,
    case when public.revision_club_enabled()
      then coalesce((select sum(minutes) from
        public.revision_club_sessions
       where user_id = p_me), 0) else 0 end,
    case when public.coding_practice_club_enabled()
      then coalesce((select sum(problems) from
        public.coding_practice_club_solved
       where user_id = p_me), 0) else 0 end,
    case when public.games_play_club_enabled()
      then coalesce((select sum(plays) from
        public.games_play_club_plays
       where user_id = p_me), 0) else 0 end
    into v_logs, v_listening, v_revision, v_problems,
      v_plays;
  return jsonb_build_object(
    'active', v_active, 'clubs', v_clubs,
    'byKind', v_by_kind, 'next', v_next,
    'contributions', jsonb_build_object(
      'count', v_contrib_count, 'amount', v_contrib_amount),
    'sessions', jsonb_build_object('logs', v_logs,
      'listeningMinutes', v_listening,
      'revisionMinutes', v_revision,
      'problems', v_problems, 'plays', v_plays),
    'lines', case when v_active = 0
        and v_contrib_count = 0 and v_logs = 0 then 1
      else 5 + jsonb_array_length(v_by_kind) end);
end;
$$;
revoke all on function
  public.profile_group_summary_data(uuid)
  from public, anon, authenticated;

create or replace function public.my_profile_group_summary(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_data jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.profile_group_summary_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false);
  end if;
  v_data := public.profile_group_summary_data(v_me);
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'profile_group_summary_views');
    perform public.bump_daily_stat(
      'profile_group_summary_views');
    perform public.bump_lifetime_stat(
      'profile_group_summary_rows',
      (v_data ->> 'lines')::integer);
    perform public.bump_daily_stat(
      'profile_group_summary_rows', now(),
      (v_data ->> 'lines')::integer);
  end if;
  return v_data || jsonb_build_object('enabled', true,
    'copyEnabled',
      public.profile_group_summary_copy_enabled());
end;
$$;
revoke all on function
  public.my_profile_group_summary(boolean)
  from public, anon;
grant execute on function
  public.my_profile_group_summary(boolean)
  to authenticated;

-- Copy group summary: own summary checked server-side,
-- count-only copies/lines from the real summary.
create or replace function
  public.record_profile_group_summary_copy()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_lines integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.profile_group_summary_copy_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  v_lines := (public.profile_group_summary_data(v_me)
    ->> 'lines')::integer;
  perform public.bump_lifetime_stat(
    'profile_group_summary_copies');
  perform public.bump_daily_stat(
    'profile_group_summary_copies');
  perform public.bump_lifetime_stat(
    'profile_group_summary_copy_lines', v_lines);
  return jsonb_build_object('ok', true, 'lines', v_lines);
end;
$$;
revoke all on function
  public.record_profile_group_summary_copy()
  from public, anon;
grant execute on function
  public.record_profile_group_summary_copy()
  to authenticated;

create or replace function
  public.admin_profile_group_summary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupSummaryViews', public.lifetime_stat(
      'profile_group_summary_views'),
    'groupSummaryViewsToday', public.daily_stat(
      'profile_group_summary_views'),
    'groupSummaryRows', public.lifetime_stat(
      'profile_group_summary_rows'),
    'groupSummaryRowsToday', public.daily_stat(
      'profile_group_summary_rows'));
end;
$$;
revoke all on function
  public.admin_profile_group_summary_stats()
  from public, anon;
grant execute on function
  public.admin_profile_group_summary_stats()
  to authenticated;

create or replace function
  public.admin_profile_group_summary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupSummaryCopies', public.lifetime_stat(
      'profile_group_summary_copies'),
    'groupSummaryCopiesToday', public.daily_stat(
      'profile_group_summary_copies'),
    'groupSummaryCopyLines', public.lifetime_stat(
      'profile_group_summary_copy_lines'));
end;
$$;
revoke all on function
  public.admin_profile_group_summary_copy_stats()
  from public, anon;
grant execute on function
  public.admin_profile_group_summary_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
