-- Jam more: vote-to-skip, recently played history, duplicate queue
-- prevention, queue durations, host transfer when host is gone, and
-- cascade cleanup for every room-owned table (messages/queue/members
-- already cascade; history/votes do too, verified in this migration).

alter table public.listening_rooms
  add column if not exists track_duration_seconds integer
    check (track_duration_seconds is null or track_duration_seconds >= 0);
alter table public.listening_queue
  add column if not exists duration_seconds integer
    check (duration_seconds is null or duration_seconds >= 0);

-- Recently played (per room; re-queue from the UI).
create table if not exists public.listening_history (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.listening_rooms(code) on delete cascade,
  provider text check (provider in ('youtube', 'spotify')),
  video_id text check (video_id is null or char_length(video_id) <= 32),
  track_url text not null check (char_length(track_url) <= 500),
  track_title text check (track_title is null or char_length(track_title) <= 300),
  track_subtitle text check (track_subtitle is null or char_length(track_subtitle) <= 300),
  track_thumbnail text check (track_thumbnail is null or char_length(track_thumbnail) <= 1000),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  played_at timestamptz not null default now()
);
create index if not exists listening_history_room_idx
  on public.listening_history (room_code, played_at desc);

-- Vote-to-skip: one vote per member, tied to the current track.
create table if not exists public.listening_skip_votes (
  room_code text not null references public.listening_rooms(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  track_url text not null,
  created_at timestamptz not null default now(),
  primary key (room_code, user_id)
);

alter table public.listening_history enable row level security;
alter table public.listening_skip_votes enable row level security;
grant select, insert, delete on public.listening_history to authenticated;
grant select, insert, delete on public.listening_skip_votes to authenticated;

drop policy if exists "Room members see Jam history" on public.listening_history;
create policy "Room members see Jam history" on public.listening_history
  for select to authenticated using (public.is_listening_member(room_code));
drop policy if exists "Room members clear Jam history" on public.listening_history;
create policy "Room members clear Jam history" on public.listening_history
  for delete to authenticated using (public.is_listening_member(room_code));
-- History rows are written by the track_played trigger only.

drop policy if exists "Room members see skip votes" on public.listening_skip_votes;
create policy "Room members see skip votes" on public.listening_skip_votes
  for select to authenticated using (public.is_listening_member(room_code));
drop policy if exists "Members vote to skip as themselves" on public.listening_skip_votes;
create policy "Members vote to skip as themselves" on public.listening_skip_votes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_listening_member(room_code));
drop policy if exists "Members withdraw or clear skip votes" on public.listening_skip_votes;
create policy "Members withdraw or clear skip votes" on public.listening_skip_votes
  for delete to authenticated using (public.is_listening_member(room_code));

-- Duplicate prevention in queue: same provider+video/url once per room.
delete from public.listening_queue q
using public.listening_queue older
where q.room_code = older.room_code
  and q.provider = older.provider
  and coalesce(q.video_id, '') = coalesce(older.video_id, '')
  and q.track_url = older.track_url
  and (q.created_at, q.id) > (older.created_at, older.id);
create unique index if not exists listening_queue_no_duplicates_idx
  on public.listening_queue (room_code, provider, coalesce(video_id, ''), track_url);

-- Events: skip votes + host transfers for Admin stats.
alter table public.listening_events drop constraint if exists listening_events_event_type_check;
alter table public.listening_events add constraint listening_events_event_type_check
  check (event_type in ('room_created', 'track_queued', 'track_played',
    'chat_message', 'listener_joined', 'skip_vote', 'host_transferred'));

-- Track changes: record history, clear stale skip votes.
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
      insert into public.listening_history
        (room_code, provider, video_id, track_url, track_title,
         track_subtitle, track_thumbnail, duration_seconds)
      values (new.code, new.provider, new.video_id, new.track_url,
              new.track_title, new.track_subtitle, new.track_thumbnail,
              new.track_duration_seconds);
      delete from public.listening_skip_votes where room_code = new.code;
      -- Keep only the latest 20 history rows per room.
      delete from public.listening_history h
      where h.room_code = new.code
        and h.id not in (select id from public.listening_history
                         where room_code = new.code
                         order by played_at desc limit 20);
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
  elsif tg_table_name = 'listening_skip_votes' then
    if tg_op = 'INSERT' then
      insert into public.listening_events (event_type, room_code)
      values ('skip_vote', new.room_code);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists listening_skip_votes_event on public.listening_skip_votes;
create trigger listening_skip_votes_event
  after insert on public.listening_skip_votes
  for each row execute function public.record_listening_event();

-- Host transfer: caller must be a present member; current host must be
-- gone (no heartbeat for 5 minutes, or member row removed on leave).
create or replace function public.transfer_listening_host(p_room_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  room_row public.listening_rooms%rowtype;
  caller_name text;
begin
  select * into room_row from public.listening_rooms
  where code = p_room_code and expires_at > now() for update;
  if not found or room_row.host_id = (select auth.uid()) then
    return false;
  end if;
  select display_name into caller_name from public.listening_members
  where room_code = p_room_code and user_id = (select auth.uid())
    and last_seen_at > now() - interval '3 minutes';
  if caller_name is null then return false; end if;
  if exists (select 1 from public.listening_members
             where room_code = p_room_code and user_id = room_row.host_id
               and last_seen_at > now() - interval '5 minutes') then
    return false;
  end if;
  update public.listening_members set is_host = false
  where room_code = p_room_code;
  update public.listening_members set is_host = true, last_seen_at = now()
  where room_code = p_room_code and user_id = (select auth.uid());
  update public.listening_rooms
  set host_id = (select auth.uid()), host_name = caller_name,
      expires_at = greatest(expires_at, now() + interval '60 minutes')
  where code = p_room_code;
  insert into public.listening_events (event_type, room_code, host_name, actor_name)
  values ('host_transferred', p_room_code, caller_name, room_row.host_name);
  return true;
end;
$$;
revoke all on function public.transfer_listening_host(text) from public;
grant execute on function public.transfer_listening_host(text) to authenticated;

-- Identity guard: allow host transfer to the caller when the old host
-- is gone; everything else about room identity stays host-only.
create or replace function public.guard_listening_room_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.host_id <> (select auth.uid()) then
    if new.code is distinct from old.code
       or new.created_at is distinct from old.created_at then
      raise exception 'Only the host can change room identity';
    end if;
    if new.host_id is distinct from old.host_id
       or new.host_name is distinct from old.host_name then
      if new.host_id <> (select auth.uid())
         or exists (select 1 from public.listening_members
                    where room_code = old.code and user_id = old.host_id
                      and last_seen_at > now() - interval '5 minutes') then
        raise exception 'Only the host can change room identity';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- Admin stats: add skip votes + host transfers (rest unchanged).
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

-- Realtime for history + votes.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'listening_history') then
    alter publication supabase_realtime add table public.listening_history;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'listening_skip_votes') then
    alter publication supabase_realtime add table public.listening_skip_votes;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'listening_members') then
    alter publication supabase_realtime add table public.listening_members;
  end if;
end $$;
