-- People recently active friends (v454 BIG) + Semester planner
-- credits home line (v454 SMALL). Recently active lists only
-- people you already message (direct conversations) who are
-- online now (central 60s presence window, 5s leave grace) or
-- were here inside the window the page sends from
-- PEOPLE.recent.windowHours; blocked either way never shows,
-- only you see your list and no counts are public. The home
-- line shows your own planned semesters/courses/credits; only
-- you see it. Only counts of views / friends shown are
-- recorded, never who, courses or credits. Lifetime counters
-- only ever grow; no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('people_recent_enabled', 'true'),
  ('semester_planner_home_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_recent_views', 0),
  ('people_recent_friends_shown', 0),
  ('semester_planner_home_views', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_recently_active_friends(
  p_window_hours integer default 24)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_hours integer := least(greatest(coalesce(p_window_hours, 24), 1), 168);
  v_friends jsonb;
  v_shown integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'people_recent_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'friends', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(friend order by online desc,
           last_seen_at desc, username), '[]'::jsonb), count(*)
    into v_friends, v_shown
  from (
    select jsonb_build_object(
             'username', p.username,
             'conversationId', c.id,
             'online', pr.last_seen_at > now() - interval '60 seconds'
               and (pr.is_online is distinct from false
                 or pr.offline_at > now() - interval '5 seconds'),
             'lastSeenAt', pr.last_seen_at) as friend,
           pr.last_seen_at > now() - interval '60 seconds'
             and (pr.is_online is distinct from false
               or pr.offline_at > now() - interval '5 seconds') as online,
           pr.last_seen_at, p.username
    from public.direct_conversations c
    join public.user_profiles p
      on p.id = case when c.user_one = v_me
                     then c.user_two else c.user_one end
    join public.user_presence pr on pr.user_id = p.id
    where (c.user_one = v_me or c.user_two = v_me)
      and p.username is not null
      and p.is_active is distinct from false
      and p.is_discoverable is distinct from false
      and pr.last_seen_at > now() - make_interval(hours => v_hours)
      and not exists (select 1 from public.user_blocks b
        where (b.blocker_id = v_me and b.blocked_id = p.id)
           or (b.blocker_id = p.id and b.blocked_id = v_me))
  ) rows;
  perform public.bump_lifetime_stat('people_recent_views');
  perform public.bump_daily_stat('people_recent_views');
  perform public.bump_lifetime_stat(
    'people_recent_friends_shown', v_shown);
  perform public.bump_daily_stat(
    'people_recent_friends_shown', now(), v_shown);
  return jsonb_build_object('enabled', true, 'friends', v_friends);
end;
$$;
revoke all on function public.my_recently_active_friends(integer)
  from public, anon;
grant execute on function public.my_recently_active_friends(integer)
  to authenticated;

create or replace function public.admin_people_recent_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleRecentViews',
      public.lifetime_stat('people_recent_views'),
    'peopleRecentViewsToday',
      public.daily_stat('people_recent_views'),
    'peopleRecentFriendsShown',
      public.lifetime_stat('people_recent_friends_shown'),
    'peopleRecentFriendsShownToday',
      public.daily_stat('people_recent_friends_shown'));
end;
$$;
revoke all on function public.admin_people_recent_stats()
  from public, anon;
grant execute on function public.admin_people_recent_stats()
  to authenticated;

create or replace function public.record_semester_planner_home_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('semester_planner_enabled',
                           'semester_planner_home_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('semester_planner_home_views');
  perform public.bump_daily_stat('semester_planner_home_views');
end;
$$;
revoke all on function public.record_semester_planner_home_view()
  from public, anon;
grant execute on function public.record_semester_planner_home_view()
  to authenticated;

create or replace function public.admin_semester_planner_home_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'semesterPlannerHomeViews',
      public.lifetime_stat('semester_planner_home_views'),
    'semesterPlannerHomeViewsToday',
      public.daily_stat('semester_planner_home_views'));
end;
$$;
revoke all on function public.admin_semester_planner_home_stats()
  from public, anon;
grant execute on function public.admin_semester_planner_home_stats()
  to authenticated;

notify pgrst, 'reload schema';
