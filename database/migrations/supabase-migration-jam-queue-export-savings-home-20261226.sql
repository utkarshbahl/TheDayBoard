-- Jam queue export playlist (v452 BIG) + Savings goal progress
-- home line (v452 SMALL). Export downloads the room queue as a
-- plain-text playlist on the person's device; only counts of
-- exports and songs exported are recorded, never titles, links
-- or the room code. The home line reads the person's own goals
-- through my_split_goals; only a count of views is recorded,
-- never the goal or amounts. Lifetime counters only ever grow;
-- no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('jam_queue_export_enabled', 'true'),
  ('split_goals_home_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_queue_exports', 0),
  ('jam_queue_export_songs', 0),
  ('split_goals_home_views', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_jam_queue_export(
  p_room_code text, p_songs integer)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_songs bigint := greatest(coalesce(p_songs, 0), 0);
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_export_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_queue_exports');
  perform public.bump_daily_stat('jam_queue_exports');
  perform public.bump_lifetime_stat('jam_queue_export_songs', v_songs);
  perform public.bump_daily_stat(
    'jam_queue_export_songs', now(), v_songs);
end;
$$;
revoke all on function public.record_jam_queue_export(text, integer)
  from public, anon;
grant execute on function public.record_jam_queue_export(text, integer)
  to authenticated;

create or replace function public.admin_jam_queue_export_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueExports', public.lifetime_stat('jam_queue_exports'),
    'jamQueueExportsToday', public.daily_stat('jam_queue_exports'),
    'jamQueueExportSongs',
      public.lifetime_stat('jam_queue_export_songs'),
    'jamQueueExportSongsToday',
      public.daily_stat('jam_queue_export_songs'));
end;
$$;
revoke all on function public.admin_jam_queue_export_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_export_stats()
  to authenticated;

create or replace function public.record_split_goals_home_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_goals_home_enabled',
                           'split_goals_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_goals_home_views');
  perform public.bump_daily_stat('split_goals_home_views');
end;
$$;
revoke all on function public.record_split_goals_home_view()
  from public, anon;
grant execute on function public.record_split_goals_home_view()
  to authenticated;

create or replace function public.admin_split_goals_home_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGoalsHomeViews',
      public.lifetime_stat('split_goals_home_views'),
    'splitGoalsHomeViewsToday',
      public.daily_stat('split_goals_home_views'));
end;
$$;
revoke all on function public.admin_split_goals_home_stats()
  from public, anon;
grant execute on function public.admin_split_goals_home_stats()
  to authenticated;

notify pgrst, 'reload schema';
