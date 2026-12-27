-- Jam playlist import from own history (v486 BIG) + Home copy
-- day summary (v486 SMALL). One tap makes a new own playlist
-- from your distinct recent songs or top songs in your own
-- Jam history only; nobody else's songs are used. Copying the
-- day summary records only a count of real copies, never what
-- was in them. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('jam_playlist_import_enabled', 'true'),
  ('home_day_summary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_playlist_import_recent', 0),
  ('jam_playlist_import_top', 0),
  ('jam_playlist_import_songs', 0),
  ('home_day_summary_copies', 0)
on conflict (stat_key) do nothing;

-- maxItems mirrors LISTENING.playlists.maxItems (500) in
-- scripts/config.js, same as create_jam_playlist.
create or replace function public.create_jam_playlist_from_history(
  p_source text, p_name text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid; v_code text; v_count integer;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if p_source not in ('recent', 'top') then
    raise exception 'Unknown playlist source'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_playlists_enabled',
                           'jam_playlist_import_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    raise exception 'Playlist import is currently turned off'; end if;
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Give the playlist a name first'; end if;

  create temp table _v486_songs on commit drop as
  select * from (
    select
      (array_agg(h.video_id order by h.created_at desc))[1] as video_id,
      (array_agg(h.track_url order by h.created_at desc))[1] as track_url,
      (array_agg(h.track_title order by h.created_at desc))[1] as track_title,
      (array_agg(h.track_subtitle order by h.created_at desc))[1] as track_subtitle,
      (array_agg(h.track_thumbnail order by h.created_at desc))[1] as track_thumbnail,
      (array_agg(h.duration_seconds order by h.created_at desc))[1] as duration_seconds,
      count(*) as plays,
      max(h.created_at) as last_at
    from public.jam_my_history h
    where h.user_id = v_me and coalesce(h.track_url, '') <> ''
    group by coalesce(nullif(h.video_id, ''), h.track_url)
  ) songs
  order by case when p_source = 'top' then plays end desc nulls last,
           last_at desc
  limit 500;

  select count(*) into v_count from _v486_songs;
  if v_count < 1 then
    return jsonb_build_object('count', 0, 'source', p_source);
  end if;

  loop
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
    exit when not exists (select 1 from public.jam_playlists
                          where share_code = v_code);
  end loop;
  insert into public.jam_playlists (owner_id, name, share_code)
  values (v_me, v_name, v_code) returning id into v_id;
  insert into public.jam_playlist_items
    (playlist_id, position, provider, video_id, track_url,
     track_title, track_subtitle, track_thumbnail, duration_seconds)
  select v_id, (row_number() over (
           order by case when p_source = 'top' then plays end
                      desc nulls last, last_at desc)) - 1,
    'youtube', nullif(left(video_id, 32), ''), left(track_url, 500),
    nullif(left(track_title, 300), ''),
    nullif(left(track_subtitle, 300), ''),
    nullif(left(track_thumbnail, 1000), ''), duration_seconds
  from _v486_songs;

  insert into public.jam_playlist_daily (day, created)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set created = public.jam_playlist_daily.created + 1;
  perform public.bump_lifetime_stat('jam_playlists_created');
  perform public.bump_lifetime_stat(
    'jam_playlist_import_' || p_source);
  perform public.bump_daily_stat(
    'jam_playlist_import_' || p_source);
  perform public.bump_lifetime_stat(
    'jam_playlist_import_songs', v_count);
  return jsonb_build_object('id', v_id, 'name', v_name,
    'shareCode', v_code, 'count', v_count, 'source', p_source);
end; $$;
revoke all on function
  public.create_jam_playlist_from_history(text, text)
  from public, anon;
grant execute on function
  public.create_jam_playlist_from_history(text, text)
  to authenticated;

create or replace function
  public.admin_jam_playlist_import_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamPlaylistImportRecent',
      public.lifetime_stat('jam_playlist_import_recent'),
    'jamPlaylistImportRecentToday',
      public.daily_stat('jam_playlist_import_recent'),
    'jamPlaylistImportTop',
      public.lifetime_stat('jam_playlist_import_top'),
    'jamPlaylistImportTopToday',
      public.daily_stat('jam_playlist_import_top'),
    'jamPlaylistImportSongs',
      public.lifetime_stat('jam_playlist_import_songs'));
end; $$;
revoke all on function public.admin_jam_playlist_import_stats()
  from public, anon;
grant execute on function public.admin_jam_playlist_import_stats()
  to authenticated;

-- Copy day summary: count only, never the lines copied.
create or replace function
  public.record_home_day_summary_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('home_day_summary_enabled',
                           'home_day_summary_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('home_day_summary_copies');
  perform public.bump_daily_stat('home_day_summary_copies');
end; $$;
revoke all on function public.record_home_day_summary_copy()
  from public, anon;
grant execute on function public.record_home_day_summary_copy()
  to authenticated;

create or replace function
  public.admin_home_day_summary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'daySummaryCopies',
      public.lifetime_stat('home_day_summary_copies'),
    'daySummaryCopiesToday',
      public.daily_stat('home_day_summary_copies'));
end; $$;
revoke all on function
  public.admin_home_day_summary_copy_stats() from public, anon;
grant execute on function
  public.admin_home_day_summary_copy_stats() to authenticated;

notify pgrst, 'reload schema';
