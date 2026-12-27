-- Academics study streak calendar (v499 BIG) + Games copy
-- tournament prep (v499 SMALL). The calendar is built on the
-- device from the caller's own study log entries only; only a
-- count of calendar views is recorded, never subjects,
-- minutes or dates. Copying the tournament prep plan is
-- clipboard-only on the device; only a count of real copies
-- is recorded, never games or scores. Lifetime counters only
-- grow.

insert into public.site_settings (key, value) values
  ('study_log_streak_enabled', 'true'),
  ('games_tournament_prep_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('study_streak_calendar_views', 0),
  ('game_tournament_prep_copies', 0)
on conflict (stat_key) do nothing;

-- Same own-only entries as before, plus the streak toggle flag.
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

create or replace function public.record_study_streak_calendar_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('study_log_streak_enabled',
                           'study_log_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('study_streak_calendar_views');
  perform public.bump_daily_stat('study_streak_calendar_views');
end;
$$;
revoke all on function public.record_study_streak_calendar_view()
  from public, anon;
grant execute on function public.record_study_streak_calendar_view()
  to authenticated;

create or replace function public.admin_study_streak_calendar_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyStreakViews',
      public.lifetime_stat('study_streak_calendar_views'),
    'studyStreakViewsToday',
      public.daily_stat('study_streak_calendar_views'));
end;
$$;
revoke all on function public.admin_study_streak_calendar_stats()
  from public, anon;
grant execute on function public.admin_study_streak_calendar_stats()
  to authenticated;

-- Count-only: the plan never leaves the device.
create or replace function public.record_games_tournament_prep_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_tournaments_enabled',
                           'games_tournament_prep_enabled',
                           'games_tournament_prep_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('game_tournament_prep_copies');
  perform public.bump_daily_stat('game_tournament_prep_copies');
end;
$$;
revoke all on function public.record_games_tournament_prep_copy()
  from public, anon;
grant execute on function public.record_games_tournament_prep_copy()
  to authenticated;

create or replace function public.admin_games_tournament_prep_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'tournamentPrepCopies',
      public.lifetime_stat('game_tournament_prep_copies'),
    'tournamentPrepCopiesToday',
      public.daily_stat('game_tournament_prep_copies'));
end;
$$;
revoke all on function public.admin_games_tournament_prep_copy_stats()
  from public, anon;
grant execute on function public.admin_games_tournament_prep_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
