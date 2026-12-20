-- Jam: host always counted in Admin, loop toggle, open playback controls.
-- Root cause of "0 in room": the pre-fix event trigger rolled back every
-- listening_members insert, and the client heartbeat paused while the Jam
-- tab was hidden (host was looking at Admin), so no row ever landed.
-- Client now heartbeats regardless of visibility and awaits the first one;
-- this backfills hosts of live rooms and makes Admin include the host
-- even if their heartbeat is stale (room exists only while host hasn't
-- ended it).

alter table public.listening_rooms
  add column if not exists is_loop boolean not null default false;

insert into public.listening_members (room_code, user_id, display_name, is_host)
select code, host_id, host_name, true
from public.listening_rooms
where expires_at > now()
on conflict (room_code, user_id) do update
  set is_host = true, last_seen_at = now();

-- Playback control (pause/play/seek/loop/next) for any room member.
-- is_listening_member already covers host + recent heartbeat; the
-- identity guard trigger still stops non-hosts stealing the room.
drop policy if exists "Hosts control own rooms" on public.listening_rooms;
drop policy if exists "Room members control playback" on public.listening_rooms;
create policy "Room members control playback" on public.listening_rooms
  for update to authenticated
  using (public.is_listening_member(code))
  with check (public.is_listening_member(code));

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
    with present as (
      select mb.room_code, mb.user_id, mb.display_name, mb.is_host,
             mb.joined_at, mb.last_seen_at
      from public.listening_members mb
      where mb.last_seen_at > now() - interval '3 minutes'
      union
      -- Host is in the room until they end it, heartbeat or not.
      select r.code, r.host_id, r.host_name, true, r.created_at, now()
      from public.listening_rooms r
      where r.expires_at > now()
        and not exists (
          select 1 from public.listening_members mb
          where mb.room_code = r.code and mb.user_id = r.host_id
            and mb.last_seen_at > now() - interval '3 minutes')
    )
    select r.code, r.host_name, r.provider, r.track_url, r.is_playing,
           r.created_at, r.expires_at,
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

-- Auto-close after 60 minutes of inactivity: cap live rooms at
-- last playback activity + 60 min (client extends expires_at on
-- play/pause/seek/queue/chat activity from now on).
update public.listening_rooms
set expires_at = least(expires_at,
  greatest(now() + interval '5 minutes',
           state_updated_at + interval '60 minutes'))
where expires_at > now();
