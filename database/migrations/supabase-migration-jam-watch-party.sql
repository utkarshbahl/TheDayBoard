-- Jam Watch Party: one room, two modes (music / video). Queue, chat,
-- members and playback state stay shared; each queued/played item
-- remembers its mode so Next only advances within the current mode.

alter table public.listening_rooms
  add column if not exists mode text not null default 'music'
    check (mode in ('music', 'video'));
alter table public.listening_queue
  add column if not exists mode text not null default 'music'
    check (mode in ('music', 'video'));
alter table public.listening_history
  add column if not exists mode text not null default 'music'
    check (mode in ('music', 'video'));
alter table public.listening_events
  add column if not exists mode text
    check (mode is null or mode in ('music', 'video'));

-- Same video can be queued once as a song and once for Watch Party.
drop index if exists public.listening_queue_no_duplicates_idx;
create unique index if not exists listening_queue_no_duplicates_idx
  on public.listening_queue
    (room_code, mode, provider, coalesce(video_id, ''), track_url);

alter table public.listening_events
  drop constraint if exists listening_events_event_type_check;
alter table public.listening_events
  add constraint listening_events_event_type_check
  check (event_type in ('room_created', 'track_queued', 'track_played',
    'chat_message', 'listener_joined', 'skip_vote', 'host_transferred',
    'mode_changed'));

-- Record mode on room/track/queue events and in recently-played.
create or replace function public.record_listening_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'listening_rooms' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code, host_name, mode)
      values ('room_created', new.code, new.host_name, new.mode);
    elsif tg_op = 'UPDATE' then
      if new.mode is distinct from old.mode then
        insert into public.listening_events (event_type, room_code, host_name, mode)
        values ('mode_changed', new.code, new.host_name, new.mode);
      end if;
      if new.track_url is distinct from old.track_url
         and new.track_url is not null then
        insert into public.listening_events
          (event_type, provider, room_code, host_name, track_url, video_id,
           track_title, mode)
        values ('track_played', new.provider, new.code, new.host_name,
                new.track_url, new.video_id, new.track_title, new.mode);
        insert into public.listening_history
          (room_code, provider, video_id, track_url, track_title,
           track_subtitle, track_thumbnail, duration_seconds, mode)
        values (new.code, new.provider, new.video_id, new.track_url,
                new.track_title, new.track_subtitle, new.track_thumbnail,
                new.track_duration_seconds, new.mode);
        delete from public.listening_skip_votes where room_code = new.code;
        delete from public.listening_history h
        where h.room_code = new.code
          and h.id not in (select id from public.listening_history
                           where room_code = new.code
                           order by played_at desc limit 20);
      end if;
    end if;
  elsif tg_table_name = 'listening_queue' then
    if tg_op = 'INSERT' then
      insert into public.listening_events
        (event_type, provider, room_code, actor_name, track_url, video_id,
         track_title, mode)
      values ('track_queued', new.provider, new.room_code,
              new.added_by_name, new.track_url, new.video_id,
              new.track_title, new.mode);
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
  elsif tg_table_name = 'listening_skip_votes' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code)
      values ('skip_vote', new.room_code);
    end if;
  end if;
  return new;
end;
$$;

-- Admin rooms: include mode + track title (return type changes, so
-- drop and recreate with the same grants).
drop function if exists public.admin_jam_rooms();
create function public.admin_jam_rooms()
returns table (
  code text,
  host_name text,
  mode text,
  provider text,
  track_url text,
  track_title text,
  is_playing boolean,
  created_at timestamptz,
  expires_at timestamptz,
  queued_tracks bigint,
  messages bigint,
  member_count bigint,
  members jsonb
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
    with present as (
      select mb.room_code, mb.user_id, mb.display_name, mb.is_host,
             mb.joined_at, mb.last_seen_at
      from public.listening_members mb
      where mb.last_seen_at > now() - interval '3 minutes'
      union
      select r.code, r.host_id, r.host_name, true, r.created_at, now()
      from public.listening_rooms r
      where r.expires_at > now()
        and not exists (
          select 1 from public.listening_members mb
          where mb.room_code = r.code and mb.user_id = r.host_id
            and mb.last_seen_at > now() - interval '3 minutes')
    )
    select r.code, r.host_name, r.mode, r.provider, r.track_url,
           r.track_title, r.is_playing, r.created_at, r.expires_at,
           (select count(*) from public.listening_queue q where q.room_code = r.code),
           (select count(*) from public.listening_messages m where m.room_code = r.code),
           (select count(*) from present p where p.room_code = r.code),
           coalesce((select jsonb_agg(jsonb_build_object(
                       'name', p.display_name, 'is_host', p.is_host,
                       'last_seen_at', p.last_seen_at) order by p.is_host desc, p.joined_at)
                     from present p where p.room_code = r.code),
                    '[]'::jsonb)
    from public.listening_rooms r
    where r.expires_at > now()
    order by r.created_at desc;
end;
$$;
revoke all on function public.admin_jam_rooms() from public, anon;
grant execute on function public.admin_jam_rooms() to authenticated;

-- Admin control: switch a live room between Music and Watch Party.
-- Pauses playback so the room is not surprised mid-song/video.
create or replace function public.admin_set_jam_mode(p_code text, p_mode text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if p_mode not in ('music', 'video') then
    raise exception 'Invalid Jam mode';
  end if;
  update public.listening_rooms
  set mode = p_mode,
      is_playing = false,
      position_seconds = case
        when is_playing then position_seconds
          + extract(epoch from (now() - state_updated_at))
        else position_seconds end,
      state_updated_at = now(),
      expires_at = greatest(expires_at, now() + interval '60 minutes')
  where code = p_code and expires_at > now();
  return found;
end;
$$;
revoke all on function public.admin_set_jam_mode(text, text) from public, anon;
grant execute on function public.admin_set_jam_mode(text, text) to authenticated;

-- Admin stats: mode counts alongside the existing Jam stats.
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
    'music_rooms_now', (select count(*) from public.listening_rooms
      where expires_at > now() and mode = 'music'),
    'watch_party_rooms_now', (select count(*) from public.listening_rooms
      where expires_at > now() and mode = 'video'),
    'mode_switches', (select count(*) from public.listening_events
      where event_type = 'mode_changed'),
    'videos_queued', (select count(*) from public.listening_events
      where event_type = 'track_queued' and mode = 'video'),
    'videos_played', (select count(*) from public.listening_events
      where event_type = 'track_played' and mode = 'video'),
    'songs_queued', (select count(*) from public.listening_events
      where event_type = 'track_queued' and coalesce(mode, 'music') = 'music'),
    'songs_played', (select count(*) from public.listening_events
      where event_type = 'track_played' and coalesce(mode, 'music') = 'music'),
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
    'skip_votes', (select count(*) from public.listening_events where event_type = 'skip_vote'),
    'host_transfers', (select count(*) from public.listening_events where event_type = 'host_transferred'),
    'mode_split', coalesce((
      select jsonb_agg(jsonb_build_object('mode', mode, 'tracks', tracks)
                       order by tracks desc)
      from (select coalesce(mode, 'music') as mode, count(*) as tracks
            from public.listening_events
            where event_type in ('track_queued', 'track_played')
            group by coalesce(mode, 'music')) split), '[]'::jsonb),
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
               'provider', provider, 'mode', mode, 'plays', plays)
             order by plays desc)
      from (select track_url, max(track_title) as track_title, provider,
                   coalesce(mode, 'music') as mode, count(*) as plays
            from public.listening_events
            where event_type in ('track_queued', 'track_played')
              and track_url is not null
            group by track_url, provider, coalesce(mode, 'music')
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
