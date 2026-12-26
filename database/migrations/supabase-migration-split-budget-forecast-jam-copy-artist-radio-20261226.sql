-- Split budget forecast (v495 BIG) + Jam copy artist radio
-- queue (v495 SMALL). Forecast is worked out on the device
-- from each person's own budgets/spent; only a count of views
-- is recorded, never categories or amounts. Copying the
-- artist radio queue is clipboard-only on the device; only a
-- count of real copies is recorded, never songs or artists.
-- queue_jam_artist_radio now also returns the songs it just
-- queued (from the caller's own history) to the caller only,
-- so they can copy that mix. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('split_budget_forecast_enabled', 'true'),
  ('jam_artist_radio_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_budget_forecast_views', 0),
  ('jam_artist_radio_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.queue_jam_artist_radio(
  p_room_code text, p_artist_limit int, p_per_artist int)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_songs jsonb := '[]'::jsonb;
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
      'skipped', 0, 'artists', 0, 'songs', '[]'::jsonb);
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
    returning track_title, track_subtitle, sort_order
  ), songs_out as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'name', track_title, 'artist', track_subtitle)
             order by sort_order), '[]'::jsonb) as songs
      from inserted
  )
  select (select total from counted),
         (select artists from counted),
         (select count(*)::integer from inserted),
         (select songs from songs_out)
    into v_total, v_artists, v_queued, v_songs;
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
    'skipped', greatest(v_total - v_queued, 0), 'songs', v_songs);
end;
$$;
revoke all on function public.queue_jam_artist_radio(text, int, int)
  from public, anon;
grant execute on function public.queue_jam_artist_radio(text, int, int)
  to authenticated;


-- Count-only: categories and amounts never leave the device.
create or replace function public.record_split_budget_forecast_view()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_enabled', 'split_budgets_enabled',
                           'split_budget_forecast_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_budget_forecast_views');
  perform public.bump_daily_stat('split_budget_forecast_views');
end;
$$;
revoke all on function public.record_split_budget_forecast_view()
  from public, anon;
grant execute on function public.record_split_budget_forecast_view()
  to authenticated;

create or replace function public.admin_split_budget_forecast_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBudgetForecastViews',
      public.lifetime_stat('split_budget_forecast_views'),
    'splitBudgetForecastViewsToday',
      public.daily_stat('split_budget_forecast_views'));
end;
$$;
revoke all on function public.admin_split_budget_forecast_stats()
  from public, anon;
grant execute on function public.admin_split_budget_forecast_stats()
  to authenticated;

-- Count-only: songs and artists never leave the device.
create or replace function public.record_jam_artist_radio_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_my_history_enabled',
                           'jam_artist_enabled',
                           'jam_artist_radio_enabled',
                           'jam_artist_radio_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_artist_radio_copies');
  perform public.bump_daily_stat('jam_artist_radio_copies');
end;
$$;
revoke all on function public.record_jam_artist_radio_copy()
  from public, anon;
grant execute on function public.record_jam_artist_radio_copy()
  to authenticated;

create or replace function public.admin_jam_artist_radio_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamArtistRadioCopies',
      public.lifetime_stat('jam_artist_radio_copies'),
    'jamArtistRadioCopiesToday',
      public.daily_stat('jam_artist_radio_copies'));
end;
$$;
revoke all on function public.admin_jam_artist_radio_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_artist_radio_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
