-- Jam artist radio queue (v494 BIG) + Academics copy attendance
-- forecast (v494 SMALL). Artist radio queues a round-robin mix
-- from the caller's own top artists in their own jam_my_history
-- (most-played songs first per artist) into a room they are in,
-- skipping songs already queued or playing; nobody else's
-- history is read and artist names are never counted. Forecast
-- copies are clipboard-only on the device; only a count is
-- recorded, never subjects or numbers. Lifetime counters only
-- grow.

insert into public.site_settings (key, value) values
  ('jam_artist_radio_enabled', 'true'),
  ('attendance_forecast_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_artist_radio_uses', 0),
  ('jam_artist_radio_songs', 0),
  ('attendance_forecast_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.queue_jam_artist_radio(
  p_room_code text, p_artist_limit int, p_per_artist int)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_label text;
  v_base double precision;
  v_artists integer := 0;
  v_total integer := 0;
  v_queued integer := 0;
  v_artist_limit integer := least(greatest(coalesce(p_artist_limit, 5), 1), 10);
  v_per_artist integer := least(greatest(coalesce(p_per_artist, 3), 1), 5);
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_my_history_enabled',
                           'jam_artist_enabled',
                           'jam_artist_radio_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'queued', 0,
      'skipped', 0, 'artists', 0);
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  select '@' || username into v_label from public.user_profiles
   where id = v_me;
  select coalesce(max(sort_order), extract(epoch from now()) * 1000)
    into v_base
  from public.listening_queue where room_code = p_room_code;
  with top_artists as (
    select lower(trim(track_subtitle)) as artist_key,
           row_number() over (order by count(*) desc,
             max(created_at) desc) as artist_rank
      from public.jam_my_history
     where user_id = v_me
       and nullif(trim(track_subtitle), '') is not null
     group by 1
     order by count(*) desc, max(created_at) desc
     limit v_artist_limit
  ), songs as (
    select distinct on (k.song_key)
           k.song_key, k.plays, k.latest, h.provider, h.video_id,
           h.track_url, h.track_title, h.track_subtitle,
           h.track_thumbnail, h.duration_seconds
      from (
        select coalesce(nullif(h.video_id, ''), h.track_url,
                        lower(trim(h.track_title))) as song_key,
               count(*) as plays, max(h.created_at) as latest
          from public.jam_my_history h
         where h.user_id = v_me
           and nullif(trim(h.track_title), '') is not null
           and nullif(trim(h.track_subtitle), '') is not null
         group by 1
      ) k
      join public.jam_my_history h
        on coalesce(nullif(h.video_id, ''), h.track_url,
                    lower(trim(h.track_title))) = k.song_key
       and h.user_id = v_me
       and nullif(trim(h.track_title), '') is not null
     order by k.song_key, h.created_at desc
  ), ranked as (
    select s.*, a.artist_rank,
           row_number() over (partition by a.artist_rank
             order by s.plays desc, s.latest desc) as song_rank
      from songs s
      join top_artists a
        on lower(trim(s.track_subtitle)) = a.artist_key
     where s.provider = 'youtube'
       and nullif(trim(s.track_url), '') is not null
  ), picked as (
    select * from ranked where song_rank <= v_per_artist
  ), counted as (
    select count(*)::integer as total,
           count(distinct artist_rank)::integer as artists
      from picked
  ), inserted as (
    insert into public.listening_queue
      (room_code, added_by, added_by_name, provider, video_id,
       track_url, track_title, track_subtitle, track_thumbnail,
       duration_seconds, sort_order)
    select p_room_code, v_me, coalesce(v_label, 'Listener'),
      o.provider, o.video_id, o.track_url, o.track_title,
      o.track_subtitle, o.track_thumbnail, o.duration_seconds,
      v_base + row_number() over (
        order by o.song_rank, o.artist_rank) * 1000
    from picked o
    where not exists (
      select 1 from public.listening_queue q
       where q.room_code = p_room_code
         and ((nullif(o.video_id, '') is not null
               and q.video_id = o.video_id)
              or q.track_url = o.track_url))
      and not exists (
      select 1 from public.listening_rooms r
       where r.code = p_room_code
         and ((nullif(o.video_id, '') is not null
               and r.video_id = o.video_id)
              or r.track_url = o.track_url))
    on conflict do nothing
    returning id
  )
  select (select total from counted),
         (select artists from counted),
         (select count(*)::integer from inserted)
    into v_total, v_artists, v_queued;
  perform public.bump_lifetime_stat('jam_artist_radio_uses');
  perform public.bump_daily_stat('jam_artist_radio_uses');
  if v_queued > 0 then
    perform public.bump_lifetime_stat(
      'jam_artist_radio_songs', v_queued::bigint);
    perform public.bump_daily_stat(
      'jam_artist_radio_songs', now(), v_queued::bigint);
  end if;
  return jsonb_build_object('enabled', true,
    'queued', v_queued, 'artists', v_artists,
    'skipped', greatest(v_total - v_queued, 0));
end;
$$;
revoke all on function public.queue_jam_artist_radio(text, int, int)
  from public, anon;
grant execute on function public.queue_jam_artist_radio(text, int, int)
  to authenticated;

create or replace function public.admin_jam_artist_radio_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamArtistRadioUses',
      public.lifetime_stat('jam_artist_radio_uses'),
    'jamArtistRadioUsesToday',
      public.daily_stat('jam_artist_radio_uses'),
    'jamArtistRadioSongs',
      public.lifetime_stat('jam_artist_radio_songs'),
    'jamArtistRadioSongsToday',
      public.daily_stat('jam_artist_radio_songs'));
end;
$$;
revoke all on function public.admin_jam_artist_radio_stats()
  from public, anon;
grant execute on function public.admin_jam_artist_radio_stats()
  to authenticated;

-- Count-only: subjects and numbers never leave the device.
create or replace function public.record_attendance_forecast_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('attendance_enabled',
                           'attendance_forecast_enabled',
                           'attendance_forecast_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('attendance_forecast_copies');
  perform public.bump_daily_stat('attendance_forecast_copies');
end;
$$;
revoke all on function public.record_attendance_forecast_copy()
  from public, anon;
grant execute on function public.record_attendance_forecast_copy()
  to authenticated;

create or replace function public.admin_attendance_forecast_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'attendanceForecastCopies',
      public.lifetime_stat('attendance_forecast_copies'),
    'attendanceForecastCopiesToday',
      public.daily_stat('attendance_forecast_copies'));
end;
$$;
revoke all on function public.admin_attendance_forecast_copy_stats()
  from public, anon;
grant execute on function public.admin_attendance_forecast_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
