-- Jam open queue: everyone in a room can add, reorder, remove
-- and play queued songs. Host keeps pause/seek/end-room in the UI;
-- room identity fields are protected by trigger for non-hosts.

alter table public.listening_queue
  add column if not exists sort_order double precision
  not null default (extract(epoch from clock_timestamp()) * 1000);

update public.listening_queue q
set sort_order = extract(epoch from q.created_at) * 1000
where q.sort_order is null or q.sort_order = 0;

create index if not exists listening_queue_room_order_idx
  on public.listening_queue (room_code, sort_order, created_at);

grant update on public.listening_queue to authenticated;

-- Membership helper: host, or a member seen recently (heartbeat).
create or replace function public.is_listening_member(p_room_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.listening_rooms r
    where r.code = p_room_code
      and r.expires_at > now()
      and (
        r.host_id = (select auth.uid())
        or exists (
          select 1 from public.listening_members m
          where m.room_code = r.code
            and m.user_id = (select auth.uid())
            and m.last_seen_at > now() - interval '10 minutes'
        )
      )
  );
$$;
revoke all on function public.is_listening_member(text) from public;
grant execute on function public.is_listening_member(text) to authenticated;

-- Queue: any room member can add (as themselves), reorder/modify, remove.
drop policy if exists "Users add own queue items" on public.listening_queue;
create policy "Room members add own queue items" on public.listening_queue
  for insert to authenticated
  with check (
    added_by = (select auth.uid())
    and public.is_listening_member(room_code)
  );

drop policy if exists "Host or adder removes queue items" on public.listening_queue;
drop policy if exists "Room members remove queue items" on public.listening_queue;
create policy "Room members remove queue items" on public.listening_queue
  for delete to authenticated
  using (public.is_listening_member(room_code));

drop policy if exists "Room members modify queue items" on public.listening_queue;
create policy "Room members modify queue items" on public.listening_queue
  for update to authenticated
  using (public.is_listening_member(room_code))
  with check (public.is_listening_member(room_code));

-- Rooms: any room member can start a queued/searched track
-- (update playback state), but cannot steal/rename the room.
create or replace function public.guard_listening_room_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.host_id <> (select auth.uid()) then
    if new.code is distinct from old.code
       or new.host_id is distinct from old.host_id
       or new.host_name is distinct from old.host_name
       or new.created_at is distinct from old.created_at then
      raise exception 'Only the host can change room identity';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists listening_room_identity_guard on public.listening_rooms;
create trigger listening_room_identity_guard
  before update on public.listening_rooms
  for each row execute function public.guard_listening_room_identity();

drop policy if exists "Hosts control own rooms" on public.listening_rooms;
drop policy if exists "Room members control playback" on public.listening_rooms;
create policy "Room members control playback" on public.listening_rooms
  for update to authenticated
  using (public.is_listening_member(code))
  with check (public.is_listening_member(code));
