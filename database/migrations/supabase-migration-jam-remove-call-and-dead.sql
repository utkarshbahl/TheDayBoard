-- Remove Jam room call backend and dead Watch Party / Loop /
-- Instagram-analyzer leftovers. Code for all of these is gone.

-- Room call: private WebRTC signaling policy.
drop policy if exists "Active Jam members use private call channels"
  on realtime.messages;

-- Watch Party: admin mode switch RPC.
drop function if exists public.admin_set_jam_mode(text, text);

-- Event trigger without mode.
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
    elsif tg_op = 'UPDATE' then
      if new.track_url is distinct from old.track_url
         and new.track_url is not null then
        insert into public.listening_events
          (event_type, provider, room_code, host_name, track_url, video_id,
           track_title)
        values ('track_played', new.provider, new.code, new.host_name,
                new.track_url, new.video_id, new.track_title);
        insert into public.listening_history
          (room_code, provider, video_id, track_url, track_title,
           track_subtitle, track_thumbnail, duration_seconds)
        values (new.code, new.provider, new.video_id, new.track_url,
                new.track_title, new.track_subtitle, new.track_thumbnail,
                new.track_duration_seconds);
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
         track_title)
      values ('track_queued', new.provider, new.room_code,
              new.added_by_name, new.track_url, new.video_id,
              new.track_title);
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

-- Admin rooms without mode (return type changes: drop + recreate).
drop function if exists public.admin_jam_rooms();
create function public.admin_jam_rooms()
returns table (
  code text,
  host_name text,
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
    select r.code, r.host_name, r.provider, r.track_url,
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

-- Admin stats without mode keys.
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
    'skip_votes', (select count(*) from public.listening_events where event_type = 'skip_vote'),
    'host_transfers', (select count(*) from public.listening_events where event_type = 'host_transferred'),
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
      from (select track_url, max(track_title) as track_title, provider,
                   count(*) as plays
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
revoke all on function public.admin_jam_stats() from public, anon;
grant execute on function public.admin_jam_stats() to authenticated;

-- Queue duplicate index without mode (dedupe first, keep earliest).
delete from public.listening_queue q
using public.listening_queue keep
where q.room_code = keep.room_code
  and q.provider = keep.provider
  and coalesce(q.video_id, '') = coalesce(keep.video_id, '')
  and q.track_url = keep.track_url
  and q.ctid > keep.ctid;
drop index if exists public.listening_queue_no_duplicates_idx;
create unique index listening_queue_no_duplicates_idx
  on public.listening_queue
    (room_code, provider, coalesce(video_id, ''), track_url);

-- Dead event type + columns.
delete from public.listening_events where event_type = 'mode_changed';
alter table public.listening_events
  drop constraint if exists listening_events_event_type_check;
alter table public.listening_events
  add constraint listening_events_event_type_check
  check (event_type in ('room_created', 'track_queued', 'track_played',
    'chat_message', 'listener_joined', 'skip_vote', 'host_transferred'));

alter table public.listening_rooms drop column if exists mode;
alter table public.listening_rooms drop column if exists is_loop;
alter table public.listening_queue drop column if exists mode;
alter table public.listening_history drop column if exists mode;
alter table public.listening_events drop column if exists mode;

-- Dead Instagram-analyzer setting.
delete from public.site_settings where key = 'instagram_analyzer_enabled';
