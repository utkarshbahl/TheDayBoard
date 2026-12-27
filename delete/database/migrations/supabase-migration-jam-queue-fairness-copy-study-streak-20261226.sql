-- Jam queue fairness report (v500 BIG) + Academics copy study
-- streak (v500 SMALL). The fairness report is built on the
-- device from the queue and members already visible in the
-- room; the server only checks membership and records counts
-- of views and queue songs covered, never names, titles or
-- which room. Copying the study streak is clipboard-only;
-- only a count of real copies is recorded, never subjects,
-- minutes or dates. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('jam_queue_fairness_enabled', 'true'),
  ('study_log_streak_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_queue_fairness_views', 0),
  ('jam_queue_fairness_songs', 0),
  ('study_streak_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_jam_queue_fairness_view(
  p_room_code text)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(trim(coalesce(p_room_code, '')));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_fairness_enabled'
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.listening_rooms r
     where r.code = v_code and r.expires_at > now()
       and (r.host_id = v_me or exists (
         select 1 from public.listening_members m
          where m.room_code = r.code and m.user_id = v_me
            and m.last_seen_at > now() - interval '10 minutes')))
  then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_queue_fairness_views');
  perform public.bump_daily_stat('jam_queue_fairness_views');
  perform public.bump_lifetime_stat('jam_queue_fairness_songs',
    (select count(*)::integer from public.listening_queue q
      where q.room_code = v_code));
end;
$$;
revoke all on function public.record_jam_queue_fairness_view(text)
  from public, anon;
grant execute on function public.record_jam_queue_fairness_view(text)
  to authenticated;

create or replace function public.admin_jam_queue_fairness_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueFairnessViews',
      public.lifetime_stat('jam_queue_fairness_views'),
    'jamQueueFairnessViewsToday',
      public.daily_stat('jam_queue_fairness_views'),
    'jamQueueFairnessSongs',
      public.lifetime_stat('jam_queue_fairness_songs'));
end;
$$;
revoke all on function public.admin_jam_queue_fairness_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_fairness_stats()
  to authenticated;

-- Same own-only entries as before, plus the copy toggle flag.
create or replace function public.my_study_log()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'study_log_enabled' and value = 'false'),
    'weeklyEnabled', not exists (select 1 from public.site_settings
      where key = 'study_log_weekly_enabled' and value = 'false'),
    'streakEnabled', not exists (select 1 from public.site_settings
      where key = 'study_log_streak_enabled' and value = 'false'),
    'streakCopyEnabled', not exists (select 1 from public.site_settings
      where key = 'study_log_streak_copy_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(entry order by studied_on desc, created_at desc)
      from (
        select studied_on, created_at, jsonb_build_object(
          'id', id, 'subject', subject, 'minutes', minutes,
          'studiedOn', studied_on) as entry
        from public.study_sessions where user_id = v_me) page),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_study_log() from public, anon;
grant execute on function public.my_study_log() to authenticated;

create or replace function public.record_study_streak_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('study_log_streak_copy_enabled',
                           'study_log_streak_enabled',
                           'study_log_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('study_streak_copies');
  perform public.bump_daily_stat('study_streak_copies');
end;
$$;
revoke all on function public.record_study_streak_copy()
  from public, anon;
grant execute on function public.record_study_streak_copy()
  to authenticated;

create or replace function public.admin_study_streak_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyStreakCopies',
      public.lifetime_stat('study_streak_copies'),
    'studyStreakCopiesToday',
      public.daily_stat('study_streak_copies'));
end;
$$;
revoke all on function public.admin_study_streak_copy_stats()
  from public, anon;
grant execute on function public.admin_study_streak_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
