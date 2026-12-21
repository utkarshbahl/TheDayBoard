-- Remove the Jam Spotify provider completely (2026-12-21): clear any
-- leftover Spotify tracks, tighten provider checks to YouTube only,
-- and drop the now-meaningless Admin platform split.
do $$
declare
  provider_check record;
begin
  if to_regclass('public.listening_rooms') is null
     or to_regclass('public.listening_queue') is null
     or to_regclass('public.listening_history') is null
     or to_regclass('public.listening_events') is null then
    raise exception 'Run the Jam room, Jam more and Jam admin migrations first.';
  end if;

  update public.listening_rooms
     set provider = null, video_id = null, track_url = null,
         track_title = null, track_subtitle = null,
         track_thumbnail = null, track_duration_seconds = null,
         is_playing = false, position_seconds = 0
   where provider = 'spotify';
  delete from public.listening_queue where provider = 'spotify';
  delete from public.listening_history where provider = 'spotify';
  delete from public.listening_events where provider = 'spotify';

  for provider_check in
    select conrelid::regclass as relation, conname
    from pg_constraint
    where contype = 'c'
      and conrelid in (
        'public.listening_rooms'::regclass,
        'public.listening_queue'::regclass,
        'public.listening_history'::regclass,
        'public.listening_events'::regclass
      )
      and pg_get_constraintdef(oid) ilike '%provider%'
  loop
    execute format('alter table %s drop constraint %I',
      provider_check.relation, provider_check.conname);
  end loop;

  alter table public.listening_rooms
    add constraint listening_rooms_provider_check
    check (provider is null or provider = 'youtube');
  alter table public.listening_queue
    add constraint listening_queue_provider_check
    check (provider = 'youtube');
  alter table public.listening_history
    add constraint listening_history_provider_check
    check (provider is null or provider = 'youtube');
  alter table public.listening_events
    add constraint listening_events_provider_check
    check (provider is null or provider = 'youtube');
end;
$$;

-- Admin stats without platform_split (YouTube is the only provider).
create or replace function public.admin_jam_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  select jsonb_build_object(
    'active_rooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'total_rooms', (select count(*) from public.listening_events where event_type = 'room_created'),
    'rooms_today', (select count(*) from public.listening_events
      where event_type = 'room_created' and created_at >= date_trunc('day', now())),
    'listeners_now', (select count(*) from public.listening_members
      where last_seen_at > now() - interval '35 seconds'),
    'listeners_peak', coalesce((select max(value) from public.listening_events
      where event_type = 'listener_joined'), 0),
    'total_joins', (select count(*) from public.listening_events where event_type = 'listener_joined'),
    'tracks_queued', (select count(*) from public.listening_events where event_type = 'track_queued'),
    'tracks_played', (select count(*) from public.listening_events where event_type = 'track_played'),
    'queued_now', (select count(*) from public.listening_queue),
    'chat_messages', (select count(*) from public.listening_events where event_type = 'chat_message'),
    'skip_votes', (select count(*) from public.listening_events where event_type = 'skip_vote'),
    'host_transfers', (select count(*) from public.listening_events where event_type = 'host_transferred'),
    'top_tracks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'track_url', track_url, 'track_title', track_title,
               'plays', plays)
             order by plays desc)
      from (select track_url, max(track_title) as track_title,
                   count(*) as plays
            from public.listening_events
            where event_type in ('track_queued', 'track_played')
              and track_url is not null
            group by track_url
            order by plays desc limit 5) top), '[]'::jsonb),
    'top_hosts', coalesce((
      select jsonb_agg(jsonb_build_object('host_name', host_name, 'rooms', rooms)
                       order by rooms desc)
      from (select host_name, count(*) as rooms from public.listening_events
            where event_type = 'room_created' and host_name is not null
            group by host_name order by rooms desc limit 5) hosts), '[]'::jsonb),
    'trend_7d', coalesce((
      select jsonb_agg(jsonb_build_object('day', day, 'rooms', rooms) order by day)
      from (select date_trunc('day', created_at)::date as day, count(*) as rooms
            from public.listening_events
            where event_type = 'room_created'
              and created_at >= date_trunc('day', now()) - interval '6 days'
            group by 1) trend), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.admin_jam_stats() from public, anon;
grant execute on function public.admin_jam_stats() to authenticated;
