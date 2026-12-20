-- Jam admin: members table with heartbeat (presence alone is ephemeral
-- and invisible to Admin), usage events for totals/top lists/platform
-- split/peak listeners, and admin-only RPCs (rooms, stats, close).
create table if not exists public.listening_members (
  room_code text not null references public.listening_rooms(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  is_host boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (room_code, user_id)
);
create index if not exists listening_members_room_idx
  on public.listening_members (room_code, last_seen_at);

alter table public.listening_members enable row level security;
grant select, insert, update, delete on public.listening_members to authenticated;
drop policy if exists "Signed-in users see Jam members" on public.listening_members;
create policy "Signed-in users see Jam members" on public.listening_members
  for select to authenticated using (true);
drop policy if exists "Users join Jam rooms as themselves" on public.listening_members;
create policy "Users join Jam rooms as themselves" on public.listening_members
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "Users heartbeat own Jam membership" on public.listening_members;
create policy "Users heartbeat own Jam membership" on public.listening_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "Users leave Jam rooms" on public.listening_members;
create policy "Users leave Jam rooms" on public.listening_members
  for delete to authenticated using (user_id = (select auth.uid()));

create table if not exists public.listening_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (event_type in (
    'room_created', 'track_queued', 'track_played',
    'chat_message', 'reaction', 'listener_joined')),
  provider text check (provider in ('youtube', 'spotify', 'apple')),
  room_code text,
  host_name text,
  actor_name text,
  track_url text,
  video_id text,
  value integer,
  created_at timestamptz not null default now()
);
create index if not exists listening_events_type_idx
  on public.listening_events (event_type, created_at);

alter table public.listening_events enable row level security;
grant select on public.listening_events to authenticated;
drop policy if exists "Admins read Jam events" on public.listening_events;
create policy "Admins read Jam events" on public.listening_events
  for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.record_listening_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'listening_rooms' and tg_op = 'INSERT' then
    insert into public.listening_events (event_type, room_code, host_name)
    values ('room_created', new.code, new.host_name);
  elsif tg_table_name = 'listening_rooms' and tg_op = 'UPDATE'
        and new.track_url is distinct from old.track_url
        and new.track_url is not null then
    insert into public.listening_events
      (event_type, provider, room_code, host_name, track_url, video_id)
    values ('track_played', new.provider, new.code, new.host_name,
            new.track_url, new.video_id);
  elsif tg_table_name = 'listening_queue' and tg_op = 'INSERT' then
    insert into public.listening_events
      (event_type, provider, room_code, actor_name, track_url, video_id)
    values ('track_queued', new.provider, new.room_code,
            new.added_by_name, new.track_url, new.video_id);
  elsif tg_table_name = 'listening_messages' and tg_op = 'INSERT' then
    insert into public.listening_events (event_type, room_code, actor_name)
    values (
      case when new.body in ('❤️', '🔥', '😂', '👏', '🎵')
           then 'reaction' else 'chat_message' end,
      new.room_code, new.sender_name);
  elsif tg_table_name = 'listening_members' and tg_op = 'INSERT' then
    -- value = listeners online right after this join (for peak).
    insert into public.listening_events (event_type, room_code, actor_name, value)
    values ('listener_joined', new.room_code, new.display_name,
      (select count(*) from public.listening_members
        where last_seen_at > now() - interval '90 seconds'));
  end if;
  return new;
end;
$$;

drop trigger if exists listening_rooms_event on public.listening_rooms;
create trigger listening_rooms_event
  after insert or update of track_url on public.listening_rooms
  for each row execute function public.record_listening_event();
drop trigger if exists listening_queue_event on public.listening_queue;
create trigger listening_queue_event
  after insert on public.listening_queue
  for each row execute function public.record_listening_event();
drop trigger if exists listening_messages_event on public.listening_messages;
create trigger listening_messages_event
  after insert on public.listening_messages
  for each row execute function public.record_listening_event();
drop trigger if exists listening_members_event on public.listening_members;
create trigger listening_members_event
  after insert on public.listening_members
  for each row execute function public.record_listening_event();

-- Backfill current rows once so totals are not zero on day one.
insert into public.listening_events (event_type, provider, room_code, host_name, created_at)
select 'room_created', provider, code, host_name, created_at
from public.listening_rooms
where not exists (select 1 from public.listening_events);
insert into public.listening_events
  (event_type, provider, room_code, actor_name, track_url, video_id, created_at)
select 'track_queued', provider, room_code, added_by_name, track_url, video_id, created_at
from public.listening_queue
where not exists (
  select 1 from public.listening_events where event_type = 'track_queued');

create or replace function public.admin_jam_rooms()
returns table (
  code text,
  host_name text,
  provider text,
  track_url text,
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
    select r.code, r.host_name, r.provider, r.track_url, r.is_playing,
           r.created_at, r.expires_at,
           (select count(*) from public.listening_queue q where q.room_code = r.code),
           (select count(*) from public.listening_messages m where m.room_code = r.code),
           (select count(*) from public.listening_members mb
             where mb.room_code = r.code and mb.last_seen_at > now() - interval '90 seconds'),
           coalesce((select jsonb_agg(jsonb_build_object(
                       'name', mb.display_name, 'is_host', mb.is_host,
                       'last_seen_at', mb.last_seen_at) order by mb.joined_at)
                     from public.listening_members mb
                     where mb.room_code = r.code
                       and mb.last_seen_at > now() - interval '90 seconds'),
                    '[]'::jsonb)
    from public.listening_rooms r
    where r.expires_at > now()
    order by r.created_at desc;
end;
$$;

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
    'reactions', (select count(*) from public.listening_events where event_type = 'reaction'),
    'platform_split', coalesce((
      select jsonb_agg(jsonb_build_object('provider', provider, 'tracks', tracks)
                       order by tracks desc)
      from (select provider, count(*) as tracks from public.listening_events
            where event_type in ('track_queued', 'track_played')
              and provider is not null
            group by provider) split), '[]'::jsonb),
    'top_tracks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'track_url', track_url, 'provider', provider, 'plays', plays)
             order by plays desc)
      from (select track_url, provider, count(*) as plays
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

create or replace function public.admin_close_jam_room(p_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  delete from public.listening_rooms where code = p_code;
  get diagnostics removed = row_count;
  return removed > 0;
end;
$$;

revoke all on function public.admin_jam_rooms() from public, anon;
revoke all on function public.admin_jam_stats() from public, anon;
revoke all on function public.admin_close_jam_room(text) from public, anon;
grant execute on function public.admin_jam_rooms() to authenticated;
grant execute on function public.admin_jam_stats() to authenticated;
grant execute on function public.admin_close_jam_room(text) to authenticated;
