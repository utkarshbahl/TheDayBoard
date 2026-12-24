-- Fix Admin Jam / lifetime trend queries: generate_series alias "day"
-- collided with daily_stat_counters.day, causing
-- column reference "day" is ambiguous.
create or replace function public.admin_jam_stats()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'active_rooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'total_rooms', public.lifetime_stat('jam_rooms'),
    'rooms_today', public.daily_stat('jam_rooms', ist_today),
    'listeners_now', (select count(*) from public.listening_members where last_seen_at > now() - interval '35 seconds'),
    'listeners_peak', public.lifetime_stat('jam_listeners_peak'),
    'total_joins', public.lifetime_stat('jam_joins'),
    'tracks_queued', public.lifetime_stat('jam_tracks_queued'),
    'tracks_played', public.lifetime_stat('jam_tracks_played'),
    'queued_now', (select count(*) from public.listening_queue),
    'chat_messages', public.lifetime_stat('jam_chat_messages'),
    'skip_votes', public.lifetime_stat('jam_skip_votes'),
    'host_transfers', public.lifetime_stat('jam_host_transfers'),
    'top_tracks', coalesce((
      select jsonb_agg(jsonb_build_object('track_url', t.track_url, 'track_title', t.track_title, 'plays', t.plays)
                       order by t.plays desc)
      from public.jam_track_totals t
    ), '[]'::jsonb),
    'top_hosts', coalesce((
      select jsonb_agg(jsonb_build_object('host_name', h.host_name, 'rooms', h.rooms) order by h.rooms desc)
      from public.jam_host_totals h
    ), '[]'::jsonb),
    'trend_7d', coalesce((
      select jsonb_agg(jsonb_build_object('day', gs.trend_day::date, 'rooms', coalesce(d.total, 0)) order by gs.trend_day)
      from generate_series(ist_today - 6, ist_today, interval '1 day') as gs(trend_day)
      left join public.daily_stat_counters d on d.day = gs.trend_day::date and d.stat_key = 'jam_rooms'
    ), '[]'::jsonb)
  );
end $function$;

create or replace function public.admin_lifetime_stats()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  counters jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  select coalesce(jsonb_object_agg(c.stat_key, c.total), '{}'::jsonb) into counters
  from public.lifetime_stat_counters c;
  counters := counters || jsonb_build_object(
    'unique_visitors', (select count(*) from public.lifetime_visitors),
    'game_players', (select count(distinct g.user_id) from public.game_player_totals g),
    'app_downloads', greatest(public.lifetime_stat('app_downloads'),
      coalesce((select sum(a.downloads) from public.app_download_counts a), 0)),
    'jam_surround_uses', greatest(public.lifetime_stat('jam_surround_uses'),
      coalesce((select sum(s.uses) from public.jam_multi_speaker_stats s), 0))
  );
  return jsonb_build_object(
    'counters', counters,
    'games', jsonb_build_object(
      'total', public.lifetime_stat('games'),
      'today', public.daily_stat('games', ist_today),
      'week', coalesce((select sum(d.total) from public.daily_stat_counters d
                         where d.stat_key = 'games' and d.day > ist_today - 7 and d.day <= ist_today), 0),
      'players', (select count(distinct g.user_id) from public.game_player_totals g),
      'perGame', coalesce((
        select jsonb_object_agg(substring(c.stat_key from 7), c.total)
        from public.lifetime_stat_counters c where c.stat_key like 'games:%'
      ), '{}'::jsonb),
      'trend7d', coalesce((
        select jsonb_agg(jsonb_build_object('day', gs.trend_day::date, 'count', coalesce(d.total, 0)) order by gs.trend_day)
        from generate_series(ist_today - 6, ist_today, interval '1 day') as gs(trend_day)
        left join public.daily_stat_counters d
          on d.day = gs.trend_day::date and d.stat_key = 'games'
      ), '[]'::jsonb)
    )
  );
end $function$;

revoke all on function public.admin_jam_stats() from public, anon;
grant execute on function public.admin_jam_stats() to authenticated;
revoke all on function public.admin_lifetime_stats() from public, anon;
grant execute on function public.admin_lifetime_stats() to authenticated;
