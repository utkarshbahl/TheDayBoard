-- Profile personal recap (v538 BIG) + Home copy today
-- (v538 SMALL). The recap sums up only the signed-in
-- person's own activity (this semester / this year / all
-- time, IST) across Jam listening, games, coding log,
-- study, Split settled, clubs diary and messages they
-- sent; nobody else can read it and no counts are public.
-- Copying today records only counts of copies and lines,
-- never what was in them. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('profile_recap_enabled', 'true'),
  ('home_today_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('profile_recap_views', 0),
  ('profile_recap_rows', 0),
  ('profile_recap_period_semester', 0),
  ('profile_recap_period_year', 0),
  ('profile_recap_period_all', 0),
  ('home_today_copies', 0),
  ('home_today_copy_lines', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_profile_recap(
  p_period text default 'semester')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_period text := case when p_period in ('semester', 'year', 'all')
                        then p_period else 'semester' end;
  v_start date;
  v_off text[];
  v_jam jsonb; v_games jsonb; v_coding jsonb; v_study jsonb;
  v_split jsonb; v_clubs jsonb; v_msgs jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_recap_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  select coalesce(array_agg(key), '{}') into v_off
    from public.site_settings where value = 'false';
  v_start := case v_period
    when 'year' then date_trunc('year', v_today)::date
    when 'all' then date '1900-01-01'
    else case when extract(month from v_today) <= 6
              then make_date(extract(year from v_today)::int, 1, 1)
              else make_date(extract(year from v_today)::int, 7, 1)
         end end;

  if not ('jam_my_history_enabled' = any (v_off)) then
    select jsonb_build_object(
      'plays', count(*),
      'songs', count(distinct coalesce(
        nullif(trim(video_id), ''),
        lower(trim(coalesce(track_title, ''))))),
      'artists', count(distinct lower(trim(track_subtitle)))
        filter (where nullif(trim(coalesce(track_subtitle, '')), '')
                      is not null),
      'topSong', (select nullif(trim(max(track_title)), '')
                    from public.jam_my_history
                   where user_id = v_me
                     and (created_at at time zone 'Asia/Kolkata')::date
                         between v_start and v_today
                   group by coalesce(nullif(trim(video_id), ''),
                     lower(trim(coalesce(track_title, ''))))
                   order by count(*) desc, max(created_at) desc
                   limit 1),
      'topSongCount', coalesce((select count(*)
                    from public.jam_my_history
                   where user_id = v_me
                     and (created_at at time zone 'Asia/Kolkata')::date
                         between v_start and v_today
                   group by coalesce(nullif(trim(video_id), ''),
                     lower(trim(coalesce(track_title, ''))))
                   order by count(*) desc, max(created_at) desc
                   limit 1), 0))
      into v_jam
      from public.jam_my_history
     where user_id = v_me
       and (created_at at time zone 'Asia/Kolkata')::date
           between v_start and v_today;
  end if;

  if not ('games_enabled' = any (v_off)) then
    select jsonb_build_object(
      'plays', count(*),
      'wins', count(*) filter (where won),
      'games', count(distinct game))
      into v_games
      from public.game_events
     where user_id = v_me
       and (created_at at time zone 'Asia/Kolkata')::date
           between v_start and v_today;
  end if;

  if not ('coding_problem_log_enabled' = any (v_off)) then
    select jsonb_build_object(
      'problems', count(*),
      'days', count(distinct solved_on))
      into v_coding
      from public.coding_problem_log
     where user_id = v_me
       and solved_on between v_start and v_today;
  end if;

  if not ('study_log_enabled' = any (v_off)) then
    select jsonb_build_object(
      'minutes', coalesce(sum(minutes), 0),
      'sessions', count(*),
      'subjects', count(distinct subject),
      'days', count(distinct studied_on))
      into v_study
      from public.study_sessions
     where user_id = v_me
       and studied_on between v_start and v_today;
  end if;

  if not (v_off && array['split_enabled', 'split_shared_enabled']) then
    select jsonb_build_object(
      'count', count(*),
      'paid', coalesce(round(sum(amount)
        filter (where from_user = v_me), 2), 0),
      'received', coalesce(round(sum(amount)
        filter (where to_user = v_me), 2), 0))
      into v_split
      from (
        select from_user, to_user, amount, created_at
          from public.split_shared_settlements
         where from_user = v_me or to_user = v_me
        union all
        select from_user, to_user, amount, created_at
          from public.split_group_settlements
         where from_user = v_me or to_user = v_me
      ) s
     where (created_at at time zone 'Asia/Kolkata')::date
           between v_start and v_today;
  end if;

  if not ('clubs_diary_enabled' = any (v_off)) then
    select jsonb_build_object(
      'entries', count(*),
      'clubs', count(distinct club_slug))
      into v_clubs
      from public.club_diary_entries
     where user_id = v_me
       and entry_date between v_start and v_today;
  end if;

  select jsonb_build_object(
    'sent', count(*),
    'days', count(distinct
      (created_at at time zone 'Asia/Kolkata')::date))
    into v_msgs
    from public.direct_messages
   where sender_id = v_me and deleted_at is null
     and (created_at at time zone 'Asia/Kolkata')::date
         between v_start and v_today;

  return jsonb_build_object(
    'enabled', true, 'period', v_period,
    'startDate', case when v_period = 'all' then null
                      else v_start end,
    'endDate', case when v_period = 'all' then null
                    else v_today end,
    'jam', v_jam, 'games', v_games, 'coding', v_coding,
    'study', v_study, 'split', v_split, 'clubs', v_clubs,
    'messages', v_msgs);
end;
$$;
revoke all on function public.my_profile_recap(text)
  from public, anon;
grant execute on function public.my_profile_recap(text)
  to authenticated;

-- Count-only view record: views, rows shown and period
-- picked, never what was in the recap.
create or replace function public.record_profile_recap_view(
  p_period text default 'semester', p_rows int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_period text := case when p_period in ('semester', 'year', 'all')
                        then p_period else 'semester' end;
  v_rows int := greatest(0, least(coalesce(p_rows, 0), 12));
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_recap_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('profile_recap_views');
  perform public.bump_daily_stat('profile_recap_views');
  perform public.bump_lifetime_stat(
    'profile_recap_period_' || v_period);
  if v_rows > 0 then
    perform public.bump_lifetime_stat('profile_recap_rows', v_rows);
  end if;
end;
$$;
revoke all on function
  public.record_profile_recap_view(text, int) from public, anon;
grant execute on function
  public.record_profile_recap_view(text, int) to authenticated;

create or replace function public.admin_profile_recap_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'profileRecapViews',
      public.lifetime_stat('profile_recap_views'),
    'profileRecapViewsToday',
      public.daily_stat('profile_recap_views'),
    'profileRecapRows',
      public.lifetime_stat('profile_recap_rows'),
    'profileRecapSemester',
      public.lifetime_stat('profile_recap_period_semester'),
    'profileRecapYear',
      public.lifetime_stat('profile_recap_period_year'),
    'profileRecapAll',
      public.lifetime_stat('profile_recap_period_all'));
end;
$$;
revoke all on function public.admin_profile_recap_stats()
  from public, anon;
grant execute on function public.admin_profile_recap_stats()
  to authenticated;

-- Copy today: count only, never the lines copied.
create or replace function public.record_home_today_copy(
  p_lines int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_lines int := greatest(0, least(coalesce(p_lines, 0), 12));
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('home_today_copy_enabled',
                           'home_today_centre_enabled',
                           'home_day_summary_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_today_copies');
  perform public.bump_daily_stat('home_today_copies');
  if v_lines > 0 then
    perform public.bump_lifetime_stat(
      'home_today_copy_lines', v_lines);
  end if;
end;
$$;
revoke all on function public.record_home_today_copy(int)
  from public, anon;
grant execute on function public.record_home_today_copy(int)
  to authenticated;

create or replace function public.admin_home_today_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'todayCopies', public.lifetime_stat('home_today_copies'),
    'todayCopiesToday', public.daily_stat('home_today_copies'),
    'todayCopyLines',
      public.lifetime_stat('home_today_copy_lines'));
end;
$$;
revoke all on function public.admin_home_today_copy_stats()
  from public, anon;
grant execute on function public.admin_home_today_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
