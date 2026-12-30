-- Remove Split & Spend and Messages completely (v970)
CREATE OR REPLACE FUNCTION public._delete_user_completely(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_email text;
begin
  select email into target_email from auth.users where id = p_user_id;
  if not found then
    raise exception 'User not found';
  end if;


  -- Jam stats events for rooms this user hosted (rooms themselves cascade).
  delete from public.listening_events
   where room_code in (select code from public.listening_rooms where host_id = p_user_id);
  delete from public.listening_history
   where room_code in (select code from public.listening_rooms where host_id = p_user_id);

  -- Uploaded files: avatars under <user_id>/..., message attachments owned.
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects
   where owner = p_user_id
      or (bucket_id = 'avatars' and name like p_user_id::text || '/%');

  -- Auth delete cascades profile/messages/Jam/games/split/bus/push/logs.
  delete from auth.users where id = p_user_id;
end;
$function$

CREATE OR REPLACE FUNCTION public.admin_site_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'appDownloads', greatest(public.lifetime_stat('app_downloads'),
      coalesce((select sum(downloads) from public.app_download_counts), 0)),
    'androidDownloads', coalesce((select downloads from public.app_download_counts where platform = 'android'), 0),
    'onlineNow', (select count(*) from public.user_presence
                  where last_seen_at > now() - interval '60 seconds'
                    and (is_online or offline_at > now() - interval '5 seconds')),
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'gamesPlaysToday', public.daily_stat('games', ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end $function$

CREATE OR REPLACE FUNCTION public.backfill_lifetime_stats()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.lifetime_stat_counters (stat_key, total)
  select key, value from (values
    ('page_views', (select count(*) from public.site_page_views)),
    ('access_logs', (select count(*) from public.user_access_logs)),
    ('users', (select count(*) from public.user_profiles)),
    ('screen_shares',
    ('call_logs',
    ('jam_rooms', (select count(*) from public.listening_events where event_type = 'room_created')),
    ('jam_joins', (select count(*) from public.listening_events where event_type = 'listener_joined')),
    ('jam_tracks_queued', (select count(*) from public.listening_events where event_type = 'track_queued')),
    ('jam_tracks_played', (select count(*) from public.listening_events where event_type = 'track_played')),
    ('jam_chat_messages', (select count(*) from public.listening_events where event_type = 'chat_message')),
    ('jam_skip_votes', (select count(*) from public.listening_events where event_type = 'skip_vote')),
    ('jam_host_transfers', (select count(*) from public.listening_events where event_type = 'host_transferred')),
    ('jam_listeners_peak', coalesce((select max(value) from public.listening_events where event_type = 'listener_joined'), 0)),
    ('jam_surround_uses', coalesce((select sum(uses) from public.jam_multi_speaker_stats), 0)),
    ('jam_surround_file', coalesce((select uses from public.jam_multi_speaker_stats where mode = 'file'), 0)),
    ('jam_surround_tab', coalesce((select uses from public.jam_multi_speaker_stats where mode = 'tab'), 0)),
    ('jam_surround_outputs', coalesce((select sum(outputs_total) from public.jam_multi_speaker_stats), 0)),
    ('games', (select count(*) from public.game_events)),
    ('app_downloads', coalesce((select sum(downloads) from public.app_download_counts), 0)),
    ('push_subscriptions', (select count(*) from public.push_subscriptions)),
    ('lost_found_items', (select count(*) from public.lost_found_items)),
    ('bus_live_shares', (select count(*) from public.bus_live_shares)),
    ('presence_sessions', (select count(*) from public.user_presence_sessions))
  ) as seed(key, value)
  on conflict (stat_key) do update
    set total = greatest(public.lifetime_stat_counters.total, excluded.total), updated_at = now();

  insert into public.lifetime_stat_counters (stat_key, total)
  select 'games:' || game, count(*) from public.game_events group by game
  on conflict (stat_key) do update
    set total = greatest(public.lifetime_stat_counters.total, excluded.total), updated_at = now();

  insert into public.daily_stat_counters (day, stat_key, total)
  select "day", "key", "value" from (
    select (created_at at time zone 'Asia/Kolkata')::date as "day", 'page_views' as "key", count(*) as "value" from public.site_page_views group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'access_logs', count(*) from public.user_access_logs group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'games', count(*) from public.game_events group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'jam_rooms', count(*) from public.listening_events where event_type = 'room_created' group by 1
    union all select (created_at at time zone 'Asia/Kolkata')::date, 'games:' || game, count(*) from public.game_events group by 1, game
  ) daily
  on conflict (day, stat_key) do update
    set total = greatest(public.daily_stat_counters.total, excluded.total);

  insert into public.lifetime_visitors (visitor_id, first_seen_at, last_seen_at)
  select visitor_id, min(created_at), max(created_at)
  from public.site_page_views where visitor_id is not null group by visitor_id
  on conflict (visitor_id) do update set
    first_seen_at = least(public.lifetime_visitors.first_seen_at, excluded.first_seen_at),
    last_seen_at = greatest(public.lifetime_visitors.last_seen_at, excluded.last_seen_at);
  insert into public.daily_visitors (day, visitor_id)
  select distinct (created_at at time zone 'Asia/Kolkata')::date, visitor_id
  from public.site_page_views where visitor_id is not null
  on conflict do nothing;
  insert into public.lifetime_page_views (page_path, views)
  select page_path, count(*) from public.site_page_views group by page_path
  on conflict (page_path) do update set views = greatest(public.lifetime_page_views.views, excluded.views);
  insert into public.daily_page_views (day, page_path, views)
  select (created_at at time zone 'Asia/Kolkata')::date, page_path, count(*)
  from public.site_page_views group by 1, page_path
  on conflict (day, page_path) do update set views = greatest(public.daily_page_views.views, excluded.views);

  insert into public.jam_track_totals (track_url, track_title, plays)
  select track_url, max(track_title), count(*) from public.listening_events
  where event_type in ('track_queued', 'track_played') and track_url is not null
  group by track_url
  on conflict (track_url) do update set
    plays = greatest(public.jam_track_totals.plays, excluded.plays),
    track_title = coalesce(excluded.track_title, public.jam_track_totals.track_title);
  insert into public.jam_host_totals (host_name, rooms)
  select host_name, count(*) from public.listening_events
  where event_type = 'room_created' and host_name is not null group by host_name
  on conflict (host_name) do update set rooms = greatest(public.jam_host_totals.rooms, excluded.rooms);

  insert into public.game_player_totals
    (user_id, game, plays, wins, min_score, max_score, last_played_at)
  select user_id, game, count(*), count(*) filter (where won),
         min(score), max(score), max(created_at)
  from public.game_events group by user_id, game
  on conflict (user_id, game) do update set
    plays = greatest(public.game_player_totals.plays, excluded.plays),
    wins = greatest(public.game_player_totals.wins, excluded.wins),
    min_score = least(public.game_player_totals.min_score, excluded.min_score),
    max_score = greatest(public.game_player_totals.max_score, excluded.max_score),
    last_played_at = greatest(public.game_player_totals.last_played_at, excluded.last_played_at);
end $function$

CREATE OR REPLACE FUNCTION public.cleanup_expired_site_data()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from public.listening_rooms where expires_at <= now();
  delete from public.bus_live_shares where expires_at <= now();
  delete from public.game_presence where last_seen_at < now() - interval '1 day';
end;
$function$

CREATE OR REPLACE FUNCTION public.lifetime_simple_insert_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  key text := tg_argv[0];
  at timestamptz := now();
begin
  if tg_table_name = 'user_access_logs' then at := new.created_at;
  elsif tg_table_name = 'user_profiles' then at := coalesce(new.created_at, now());
  elsif tg_table_name = 'push_subscriptions' then at := coalesce(new.created_at, now());
  elsif tg_table_name = 'lost_found_items' then at := new.created_at;
  elsif tg_table_name = 'bus_live_shares' then at := coalesce(new.updated_at, now());
  elsif tg_table_name = 'user_presence_sessions' then at := coalesce(new.last_seen_at, now());
  end if;
  perform public.bump_lifetime_stat(key);
  perform public.bump_daily_stat(key, at);
  return new;
end $function$

CREATE OR REPLACE FUNCTION public.run_retention_cleanup(p_trigger text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  days integer := public.retention_days_setting();
  cutoff timestamptz := now() - make_interval(days => days);
  run_id bigint;
  run_details jsonb := '{}'::jsonb;
  removed bigint;
  total_removed bigint := 0;
begin
  if p_trigger not in ('scheduled', 'manual') then
    raise exception 'Invalid retention trigger';
  end if;
  -- Preserve every aggregate before any detail row is removed.
  perform public.backfill_lifetime_stats();
  insert into public.retention_cleanup_runs (trigger, retention_days)
  values (p_trigger, days) returning id into run_id;
  begin
    delete from public.user_access_logs where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('accessLogs', removed); total_removed := total_removed + removed;
    delete from public.site_page_views where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('pageViews', removed); total_removed := total_removed + removed;
    delete from public.listening_history where played_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('jamHistory', removed); total_removed := total_removed + removed;
    delete from public.listening_rooms where expires_at <= now();
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('jamExpiredRooms', removed); total_removed := total_removed + removed;
    delete from public.listening_events where created_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('jamEvents', removed); total_removed := total_removed + removed;
    delete from public.user_presence_sessions where last_seen_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('presenceSessions', removed); total_removed := total_removed + removed;
    delete from public.user_presence where last_seen_at < cutoff and not is_online;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('presence', removed); total_removed := total_removed + removed;
    delete from public.push_subscriptions where updated_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('pushSubscriptions', removed); total_removed := total_removed + removed;
    delete from public.game_presence where last_seen_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('gamePresence', removed); total_removed := total_removed + removed;
    delete from public.bus_live_shares where expires_at <= now() or updated_at < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('busLiveShares', removed); total_removed := total_removed + removed;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('directCallSignals', removed); total_removed := total_removed + removed;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('groupCallSignals', removed); total_removed := total_removed + removed;
      where status in ('declined', 'cancelled', 'missed', 'ended', 'failed')
        and coalesce(ended_at, created_at) < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('directCallLogs', removed); total_removed := total_removed + removed;
      where status in ('cancelled', 'ended', 'failed')
        and coalesce(ended_at, created_at) < cutoff;
    get diagnostics removed = row_count; run_details := run_details || jsonb_build_object('groupCallLogs', removed); total_removed := total_removed + removed;
  exception when others then
    update public.retention_cleanup_runs
      set status = 'failed', error = sqlerrm, finished_at = now(),
          rows_cleaned = total_removed, details = run_details
      where id = run_id;
    raise;
  end;
  update public.retention_cleanup_runs
    set status = 'completed', rows_cleaned = total_removed,
        details = run_details, finished_at = now()
    where id = run_id;
  return jsonb_build_object(
    'id', run_id, 'trigger', p_trigger, 'retention_days', days,
    'rows_cleaned', total_removed, 'details', run_details
  );
end $function$

delete from public.site_settings where key like 'private_message%' or key like 'split_%' or key in ('jam_in_chat_enabled');
delete from public.section_visibility where section_key in ('split','people-messages','messages');
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace='public'::regnamespace
    and (p.proname like '%message%' or p.proname like '%conversation%' or p.proname like '%direct_call%' or p.proname like '%group_call%' or p.proname like '%split%' or p.proname in ('start_jam_in_chat','record_jam_chat_join','admin_jam_in_chat_stats','cleanup_expired_direct_messages'))
    and p.proname not like '%club_volunteer%' and p.proname not like '%listening%' and p.proname not like '%lost_found%'
  loop execute 'drop function if exists '||r.sig||' cascade'; end loop;
end $$;
do $$ declare r record; begin
  for r in select tablename from pg_tables where schemaname='public'
    and (tablename like 'direct_%' or tablename like 'group_call%' or tablename like 'message_%' or tablename like 'split_%' or tablename in ('conversation_members','call_caption_daily'))
  loop execute 'drop table if exists public.'||quote_ident(r.tablename)||' cascade'; end loop;
end $$;
delete from storage.objects where bucket_id='direct-message-attachments';
delete from storage.buckets where id='direct-message-attachments';
