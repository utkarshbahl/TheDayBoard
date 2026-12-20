-- Jam: one active room per host.
-- Expired rooms are cleared (queue/chat/members cascade-delete), duplicate
-- active rooms per host keep only the latest, and a unique index plus a
-- create RPC enforce the rule from now on. After a room ends or expires
-- (60 min inactivity) the host can create a new one.

delete from public.listening_rooms where expires_at <= now();

delete from public.listening_rooms r
using (
  select code,
         row_number() over (
           partition by host_id order by created_at desc, code desc
         ) as rn
  from public.listening_rooms
  where expires_at > now()
) ranked
where r.code = ranked.code and ranked.rn > 1;

create unique index if not exists listening_rooms_one_per_host_idx
  on public.listening_rooms (host_id);

-- Create-or-return-existing: serialised per host, clears the caller's
-- expired room first, and returns the existing active room instead of
-- creating a second one. Code is generated server-side (6 digits).
create or replace function public.create_listening_room(p_host_name text)
returns public.listening_rooms
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := (select auth.uid());
  existing public.listening_rooms%rowtype;
  created public.listening_rooms%rowtype;
  new_code text;
  attempt integer;
begin
  if caller is null then
    raise exception 'Sign in required';
  end if;
  if p_host_name is null or char_length(btrim(p_host_name)) not between 1 and 80 then
    raise exception 'Invalid host name';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  delete from public.listening_rooms
  where host_id = caller and expires_at <= now();
  select * into existing from public.listening_rooms
  where host_id = caller and expires_at > now()
  order by created_at desc limit 1;
  if found then
    return existing;
  end if;
  for attempt in 1..20 loop
    new_code := lpad((floor(random() * 1000000))::integer::text, 6, '0');
    begin
      insert into public.listening_rooms (code, host_id, host_name, expires_at)
      values (new_code, caller, btrim(p_host_name), now() + interval '60 minutes')
      returning * into created;
      return created;
    exception when unique_violation then
      -- Code collision (or a concurrent create won): return the
      -- caller's room if one now exists, otherwise retry a new code.
      select * into existing from public.listening_rooms
      where host_id = caller and expires_at > now()
      order by created_at desc limit 1;
      if found then
        return existing;
      end if;
    end;
  end loop;
  raise exception 'Could not create a room right now';
end;
$$;
revoke all on function public.create_listening_room(text) from public;
grant execute on function public.create_listening_room(text) to authenticated;

-- Host transfer must respect one-room-per-host: a member who already
-- hosts another active room cannot also claim this one.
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
  delete from public.listening_rooms
  where host_id = (select auth.uid()) and expires_at <= now();
  if exists (select 1 from public.listening_rooms
             where host_id = (select auth.uid()) and expires_at > now()) then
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
