-- Search group plans (v562 BIG) + Home copy group plans
-- (v562 SMALL). The Ctrl/Cmd+K palette also searches the
-- signed-in person's own/member upcoming group plans and
-- clubs (hangouts, meal/wash/trip/date plans, club crews,
-- prep circles, search parties, listening / revision /
-- practice / play clubs, savings clubs and group-chat
-- plan boards), grouped by kind, each part following its
-- own feature toggle, member/participant-only, no public
-- counts; only counts of searches/results/groups are
-- recorded, never the query or what matched. Copying the
-- Home group plans lines is clipboard-only; the server
-- records counts from the real plans, never the text.
-- Lifetime counters only grow. Labels/words mirror
-- SEARCH.groupPlans and HOME.groupPlans.copy.

insert into public.site_settings (key, value) values
  ('search_group_plans_enabled', 'true'),
  ('home_group_plans_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('group_plan_searches', 0),
  ('group_plan_search_results', 0),
  ('group_plan_search_groups', 0),
  ('home_group_plans_copies', 0),
  ('home_group_plans_copy_lines', 0)
on conflict (stat_key) do nothing;

create or replace function public.search_group_plans_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('search_personal_enabled',
                  'search_group_plans_enabled')
      and value = 'false');
$$;
revoke all on function public.search_group_plans_enabled()
  from public, anon, authenticated;

create or replace function public.home_group_plans_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_group_plans_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_group_plans_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.home_group_plans_copy_enabled()
  from public, anon, authenticated;

-- Own/member upcoming group plans only: every branch
-- checks membership (or group-chat participation) and
-- that section's own toggle, open/upcoming only, then
-- the query matches title, place/topic, date or the
-- kind's plain words. Grouped by kind with Load more
-- paging per group (offset/limit within each kind).
create or replace function public.my_group_plan_search(
  p_query text default '',
  p_group text default null,
  p_offset int default 0,
  p_limit int default 6)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_q text := lower(trim(coalesce(p_query, '')));
  v_pat text;
  v_offset int := greatest(0, coalesce(p_offset, 0));
  v_limit int := greatest(1, least(coalesce(p_limit, 6), 50));
  v_groups jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.search_group_plans_enabled() then
    return jsonb_build_object('enabled', false,
      'groups', '[]'::jsonb);
  end if;
  if char_length(v_q) < 2 then
    return jsonb_build_object('enabled', true,
      'groups', '[]'::jsonb);
  end if;
  v_pat := '%' || replace(replace(replace(v_q, '\', '\\'),
    '%', '\%'), '_', '\_') || '%';
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', g.kind, 'total', g.total, 'items', g.items)
      order by g.kind_ord), '[]'::jsonb)
    into v_groups
    from (
      select kind, max(total) as total,
        jsonb_agg(item order by ord) as items,
        min(kind_ord) as kind_ord
        from (
          select p.kind,
            jsonb_build_object('title', p.title,
              'subtitle', p.subtitle, 'date', p.plan_date,
              'time', p.plan_time) as item,
            count(*) over (partition by p.kind) as total,
            row_number() over (partition by p.kind
              order by p.sort_date nulls last,
                p.plan_time nulls last, p.sort_created) as ord,
            case p.kind
            when 'hangout' then 1
            when 'meal' then 2
            when 'wash' then 3
            when 'trip' then 4
            when 'datePlan' then 5
            when 'crew' then 6
            when 'prep' then 7
            when 'search' then 8
            when 'listening' then 9
            when 'revision' then 10
            when 'practice' then 11
            when 'play' then 12
            when 'savings' then 13
            when 'planBoard' then 14
            else 99 end as kind_ord
            from (
    select 'hangout' as kind, coalesce(t.title, '') as title,
      coalesce(t.place, '') as subtitle, to_char(t.hangout_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.hangout_time, 'HH24:MI') as plan_time, t.hangout_date as sort_date,
      t.created_at as sort_created
      from public.people_hangouts t
     where public.people_hangout_enabled() and t.closed_at is null and (t.hangout_date is null or t.hangout_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.people_hangout_members m where m.hangout_id = t.id and m.user_id = v_me))
    union all
    select 'meal' as kind, coalesce(t.meal, '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.mess_group_meal_plans t
     where public.mess_group_meal_plan_enabled() and t.cancelled_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.mess_group_meal_members m where m.plan_id = t.id and m.user_id = v_me))
    union all
    select 'wash' as kind, coalesce('', '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.plan_time, 'HH24:MI') as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.laundry_group_wash_plans t
     where public.laundry_group_wash_enabled() and t.cancelled_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.laundry_group_wash_members m where m.plan_id = t.id and m.user_id = v_me))
    union all
    select 'trip' as kind, coalesce(t.route, '') as title,
      coalesce(t.meeting_stop, '') as subtitle, to_char(t.trip_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.trip_time, 'HH24:MI') as plan_time, t.trip_date as sort_date,
      t.created_at as sort_created
      from public.bus_group_trips t
     where public.bus_group_trip_board_enabled() and t.cancelled_at is null and (t.trip_date is null or t.trip_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.bus_group_trip_members m where m.trip_id = t.id and m.user_id = v_me))
    union all
    select 'datePlan' as kind, coalesce(t.title, '') as title,
      coalesce('', '') as subtitle, to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.dates_group_plans t
     where public.dates_group_plan_enabled() and t.closed_at is null and (t.plan_date is null or t.plan_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.dates_group_plan_members m where m.plan_id = t.id and m.user_id = v_me))
    union all
    select 'crew' as kind, coalesce(t.title, '') as title,
      coalesce(t.place, '') as subtitle, to_char(t.event_date, 'YYYY-MM-DD') as plan_date,
      to_char(t.event_time, 'HH24:MI') as plan_time, t.event_date as sort_date,
      t.created_at as sort_created
      from public.club_event_crews t
     where public.clubs_event_crew_enabled() and t.cancelled_at is null and (t.event_date is null or t.event_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.club_event_crew_members m where m.crew_id = t.id and m.user_id = v_me))
    union all
    select 'prep' as kind, coalesce(t.company, '') as title,
      coalesce(t.topic, '') as subtitle, to_char(t.target_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.target_date as sort_date,
      t.created_at as sort_created
      from public.placement_prep_circles t
     where public.placements_prep_circle_enabled() and t.closed_at is null and (t.target_date is null or t.target_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.placement_prep_circle_members m where m.circle_id = t.id and m.user_id = v_me))
    union all
    select 'search' as kind, coalesce(t.item, '') as title,
      coalesce(t.last_seen, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.lost_found_search_parties t
     where public.lost_found_search_party_enabled() and t.closed_at is null and t.found_at is null
       and (t.created_by = v_me or exists (select 1 from public.lost_found_search_party_members m where m.party_id = t.id and m.user_id = v_me))
    union all
    select 'listening' as kind, coalesce(t.name, '') as title,
      coalesce('', '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.jam_listening_clubs t
     where public.jam_listening_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.jam_listening_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'revision' as kind, coalesce(t.name, '') as title,
      coalesce(t.subject, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.revision_clubs t
     where public.revision_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.revision_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'practice' as kind, coalesce(t.name, '') as title,
      coalesce(t.topic, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.coding_practice_clubs t
     where public.coding_practice_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.coding_practice_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'play' as kind, coalesce(t.name, '') as title,
      coalesce(t.focus, '') as subtitle, null::text as plan_date,
      null::text as plan_time, null::date as sort_date,
      t.created_at as sort_created
      from public.games_play_clubs t
     where public.games_play_club_enabled() and t.closed_at is null
       and (t.created_by = v_me or exists (select 1 from public.games_play_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'savings' as kind, coalesce(t.name, '') as title,
      coalesce('', '') as subtitle, to_char(t.target_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.target_date as sort_date,
      t.created_at as sort_created
      from public.split_savings_clubs t
     where public.split_savings_club_enabled() and t.closed_at is null and (t.target_date is null or t.target_date >= v_today)
       and (t.created_by = v_me or exists (select 1 from public.split_savings_club_members m where m.club_id = t.id and m.user_id = v_me))
    union all
    select 'planBoard' as kind, t.title as title,
      t.place as subtitle,
      to_char(t.plan_date, 'YYYY-MM-DD') as plan_date,
      null::text as plan_time, t.plan_date as sort_date,
      t.created_at as sort_created
      from public.message_group_plan_boards t
     where public.message_group_plan_board_enabled()
       and t.closed_at is null and t.plan_date >= v_today
       and public.is_group_plan_participant(t.conversation_id, v_me)
            ) p
           where (p_group is null or p.kind = p_group)
             and lower(p.title || ' ' || p.subtitle || ' '
                   || coalesce(p.plan_date, '') || ' '
                   || case p.kind
            when 'hangout' then 'hangout hangouts people'
            when 'meal' then 'meal plan mess lunch dinner breakfast food'
            when 'wash' then 'wash plan laundry'
            when 'trip' then 'trip board bus travel'
            when 'datePlan' then 'date plan dates'
            when 'crew' then 'club crew clubs event'
            when 'prep' then 'prep circle placements interview'
            when 'search' then 'search party lost found'
            when 'listening' then 'listening club jam music songs'
            when 'revision' then 'revision club study subject'
            when 'practice' then 'practice club coding problems'
            when 'play' then 'play club games'
            when 'savings' then 'savings club split money goal'
            when 'planBoard' then 'plan board group chat messages'
            else '' end) like v_pat escape '\'
        ) ranked
       where ord > v_offset and ord <= v_offset + v_limit
       group by kind
    ) g;
  return jsonb_build_object('enabled', true, 'groups', v_groups);
end;
$$;
revoke all on function
  public.my_group_plan_search(text, text, int, int)
  from public, anon;
grant execute on function
  public.my_group_plan_search(text, text, int, int)
  to authenticated;

-- Count-only search record: searches, results and
-- groups, never the query text or what matched.
create or replace function public.record_group_plan_search(
  p_results int default 0, p_groups int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_results int := greatest(0, least(coalesce(p_results, 0), 500));
  v_groups int := greatest(0, least(coalesce(p_groups, 0), 14));
begin
  if (select auth.uid()) is null then return; end if;
  if not public.search_group_plans_enabled() then return; end if;
  perform public.bump_lifetime_stat('group_plan_searches');
  perform public.bump_daily_stat('group_plan_searches');
  if v_results > 0 then
    perform public.bump_lifetime_stat(
      'group_plan_search_results', v_results);
  end if;
  if v_groups > 0 then
    perform public.bump_lifetime_stat(
      'group_plan_search_groups', v_groups);
  end if;
end;
$$;
revoke all on function public.record_group_plan_search(int, int)
  from public, anon;
grant execute on function public.record_group_plan_search(int, int)
  to authenticated;

create or replace function public.admin_group_plan_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlanSearches',
      public.lifetime_stat('group_plan_searches'),
    'groupPlanSearchesToday',
      public.daily_stat('group_plan_searches'),
    'groupPlanSearchResults',
      public.lifetime_stat('group_plan_search_results'),
    'groupPlanSearchGroups',
      public.lifetime_stat('group_plan_search_groups'));
end;
$$;
revoke all on function public.admin_group_plan_search_stats()
  from public, anon;
grant execute on function public.admin_group_plan_search_stats()
  to authenticated;

-- Copy group plans: count-only, lines from the real
-- upcoming plans. Needs group plans on.
create or replace function public.record_home_group_plans_copy()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_lines integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_group_plans_copy_enabled() then
    return jsonb_build_object('ok', false, 'lines', 0);
  end if;
  v_lines := jsonb_array_length(coalesce(
    public.my_home_group_plans(false) -> 'plans', '[]'::jsonb));
  if v_lines = 0 then
    return jsonb_build_object('ok', false, 'lines', 0);
  end if;
  perform public.bump_lifetime_stat('home_group_plans_copies');
  perform public.bump_daily_stat('home_group_plans_copies');
  perform public.bump_lifetime_stat(
    'home_group_plans_copy_lines', v_lines);
  return jsonb_build_object('ok', true, 'lines', v_lines);
end;
$$;
revoke all on function public.record_home_group_plans_copy()
  from public, anon;
grant execute on function public.record_home_group_plans_copy()
  to authenticated;

create or replace function
  public.admin_home_group_plans_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlansCopies',
      public.lifetime_stat('home_group_plans_copies'),
    'groupPlansCopiesToday',
      public.daily_stat('home_group_plans_copies'),
    'groupPlansCopyLines',
      public.lifetime_stat('home_group_plans_copy_lines'));
end;
$$;
revoke all on function
  public.admin_home_group_plans_copy_stats()
  from public, anon;
grant execute on function
  public.admin_home_group_plans_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
