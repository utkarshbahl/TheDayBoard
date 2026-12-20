-- Jam chat fix + song metadata + reactions removed.
-- Root cause of dead chat: record_listening_event() tested
-- new.track_url in the first IF branch; listening_messages (and
-- listening_members) rows have no track_url, so PL/pgSQL raised
-- 'record "new" has no field "track_url"' and every chat insert
-- rolled back. Branch on table name first, then touch fields.

alter table public.listening_rooms
  add column if not exists track_title text check (track_title is null or char_length(track_title) <= 300),
  add column if not exists track_subtitle text check (track_subtitle is null or char_length(track_subtitle) <= 300),
  add column if not exists track_thumbnail text check (track_thumbnail is null or char_length(track_thumbnail) <= 1000);
alter table public.listening_queue
  add column if not exists track_title text check (track_title is null or char_length(track_title) <= 300),
  add column if not exists track_subtitle text check (track_subtitle is null or char_length(track_subtitle) <= 300),
  add column if not exists track_thumbnail text check (track_thumbnail is null or char_length(track_thumbnail) <= 1000);
alter table public.listening_events
  add column if not exists track_title text;

create or replace function public.record_listening_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'listening_rooms' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, host_name)
      values ('room_created', new.code, new.host_name);
    elsif tg_op = 'UPDATE' and new.track_url is distinct from old.track_url
          and new.track_url is not null then
      insert into public.listening_events
        (event_type, provider, room_code, host_name, track_url, video_id, track_title)
      values ('track_played', new.provider, new.code, new.host_name,
              new.track_url, new.video_id, new.track_title);
    end if;
  elsif tg_table_name = 'listening_queue' then
    if tg_op = 'INSERT' then
      insert into public.listening_events
        (event_type, provider, room_code, actor_name, track_url, video_id, track_title)
      values ('track_queued', new.provider, new.room_code,
              new.added_by_name, new.track_url, new.video_id, new.track_title);
    end if;
  elsif tg_table_name = 'listening_messages' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, actor_name)
      values ('chat_message', new.room_code, new.sender_name);
    end if;
  elsif tg_table_name = 'listening_members' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, actor_name, value)
      values ('listener_joined', new.room_code, new.display_name,
        (select count(*) from public.listening_members
          where last_seen_at > now() - interval '90 seconds'));
    end if;
  end if;
  return new;
end;
$$;

-- Admin stats without reactions; top tracks carry the song title.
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
      where last_seen_at > now() - interval '90 seconds'),
    'listeners_peak', coalesce((select max(value) from public.listening_events
      where event_type = 'listener_joined'), 0),
    'total_joins', (select count(*) from public.listening_events where event_type = 'listener_joined'),
    'tracks_queued', (select count(*) from public.listening_events where event_type = 'track_queued'),
    'tracks_played', (select count(*) from public.listening_events where event_type = 'track_played'),
    'queued_now', (select count(*) from public.listening_queue),
    'chat_messages', (select count(*) from public.listening_events where event_type = 'chat_message'),
    'platform_split', coalesce((
      select jsonb_agg(jsonb_build_object('provider', provider, 'tracks', tracks)
                       order by tracks desc)
      from (select provider, count(*) as tracks from public.listening_events
            where event_type in ('track_queued', 'track_played')
              and provider is not null
            group by provider) split), '[]'::jsonb),
    'top_tracks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'track_url', track_url, 'track_title', track_title,
               'provider', provider, 'plays', plays)
             order by plays desc)
      from (select track_url, max(track_title) as track_title, provider, count(*) as plays
            from public.listening_events
            where event_type in ('track_queued', 'track_played')
              and track_url is not null
            group by track_url, provider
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
