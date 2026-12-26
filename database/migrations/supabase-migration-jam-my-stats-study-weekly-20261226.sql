-- Jam listening stats (v441 BIG) + Study log weekly total
-- (v441 SMALL). Listening stats aggregate only the caller's own
-- jam_my_history rows (top songs/artists, plain text, private);
-- nobody else can read them and no counts are public. The weekly
-- study line is computed on-device from own entries; only a
-- count of views is recorded, never the minutes. Lifetime
-- counters only ever grow; no shares or reminders.

insert into public.site_settings (key, value) values
  ('jam_my_stats_enabled', 'true'),
  ('study_log_weekly_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_my_stats_views', 0),
  ('study_log_weekly_views', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_jam_listening_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_my_stats_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  perform public.bump_lifetime_stat('jam_my_stats_views');
  perform public.bump_daily_stat('jam_my_stats_views');
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*) from public.jam_my_history
              where user_id = v_me),
    'songs', (select count(distinct coalesce(
                nullif(trim(video_id), ''),
                lower(trim(coalesce(track_title, '')))))
              from public.jam_my_history where user_id = v_me),
    'artists', (select count(distinct lower(trim(track_subtitle)))
                from public.jam_my_history
                where user_id = v_me
                  and nullif(trim(coalesce(track_subtitle, '')), '')
                      is not null),
    'topSongs', coalesce((
      select jsonb_agg(song order by plays desc, latest desc)
      from (
        select jsonb_build_object(
                 'name', nullif(trim(max(track_title)), ''),
                 'artist', nullif(trim(max(track_subtitle)), ''),
                 'count', count(*)) as song,
               count(*) as plays, max(created_at) as latest
        from public.jam_my_history
        where user_id = v_me
        group by coalesce(nullif(trim(video_id), ''),
                          lower(trim(coalesce(track_title, ''))))
      ) ranked), '[]'::jsonb),
    'topArtists', coalesce((
      select jsonb_agg(artist order by plays desc, latest desc)
      from (
        select jsonb_build_object(
                 'name', trim(max(track_subtitle)),
                 'count', count(*)) as artist,
               count(*) as plays, max(created_at) as latest
        from public.jam_my_history
        where user_id = v_me
          and nullif(trim(coalesce(track_subtitle, '')), '') is not null
        group by lower(trim(track_subtitle))
      ) ranked), '[]'::jsonb));
end;
$$;
revoke all on function public.my_jam_listening_stats()
  from public, anon;
grant execute on function public.my_jam_listening_stats()
  to authenticated;

create or replace function public.admin_jam_my_stats_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamMyStatsViews', public.lifetime_stat('jam_my_stats_views'),
    'jamMyStatsViewsToday', public.daily_stat('jam_my_stats_views'),
    'jamMyStatsPeople', (select count(distinct user_id)
                         from public.jam_my_history));
end;
$$;
revoke all on function public.admin_jam_my_stats_stats()
  from public, anon;
grant execute on function public.admin_jam_my_stats_stats()
  to authenticated;

-- my_study_log also reports whether the weekly line is on.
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

create or replace function public.record_study_log_weekly_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('study_log_weekly_enabled',
                           'study_log_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('study_log_weekly_views');
  perform public.bump_daily_stat('study_log_weekly_views');
end;
$$;
revoke all on function public.record_study_log_weekly_view()
  from public, anon;
grant execute on function public.record_study_log_weekly_view()
  to authenticated;

create or replace function public.admin_study_log_weekly_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'studyLogWeeklyViews',
      public.lifetime_stat('study_log_weekly_views'),
    'studyLogWeeklyViewsToday',
      public.daily_stat('study_log_weekly_views'));
end;
$$;
revoke all on function public.admin_study_log_weekly_stats()
  from public, anon;
grant execute on function public.admin_study_log_weekly_stats()
  to authenticated;

notify pgrst, 'reload schema';
