-- Jam room roles host/co-host (v456 BIG) + Split uneven equalise
-- button (v456 SMALL). The host can make a present member a
-- co-host (plain text beside their @username) or remove that; a
-- co-host can make the room public/private and end the room, and
-- becomes host first if the host leaves. Only the host changes
-- roles and nobody can promote themselves (guard trigger below).
-- Equalise fills equal shares in the uneven amounts box; only a
-- count of uses is recorded. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('jam_roles_enabled', 'true'),
  ('split_uneven_equalise_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_co_hosts_made', 0),
  ('jam_co_hosts_removed', 0),
  ('split_uneven_equalises', 0)
on conflict (stat_key) do nothing;

alter table public.listening_members
  add column if not exists role text not null default 'member';
do $$ begin
  alter table public.listening_members
    add constraint listening_members_role_check
    check (role in ('member', 'co_host', 'host'));
exception when duplicate_object then null;
end $$;
update public.listening_members m set role = 'host'
from public.listening_rooms r
where r.code = m.room_code and r.host_id = m.user_id
  and m.role <> 'host';

-- Role guard: joining always starts as member (host if you own
-- the room), and a role change is allowed only from the room's
-- host (never on the host's own row) or from host transfer.
create or replace function public.listening_member_role_guard()
returns trigger language plpgsql security definer
set search_path = '' as $$
declare
  v_host uuid;
begin
  select host_id into v_host from public.listening_rooms
  where code = new.room_code;
  if tg_op = 'INSERT' then
    new.role := case when v_host = new.user_id then 'host'
                     else 'member' end;
    return new;
  end if;
  if new.role is distinct from old.role
     and coalesce(current_setting('app.jam_role_bypass', true), '') <> '1'
     and not ((select auth.uid()) = v_host
              and new.user_id <> v_host
              and new.role in ('member', 'co_host')) then
    raise exception 'Only the host can change room roles';
  end if;
  return new;
end;
$$;
revoke all on function public.listening_member_role_guard()
  from public, anon, authenticated;
drop trigger if exists listening_member_role_guard
  on public.listening_members;
create trigger listening_member_role_guard
  before insert or update on public.listening_members
  for each row execute function public.listening_member_role_guard();

create or replace function public.jam_roles_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_roles_enabled' and value = 'false');
$$;
revoke all on function public.jam_roles_enabled()
  from public, anon, authenticated;

create or replace function public.is_jam_co_host(p_room_code text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_roles_enabled() and exists (
    select 1 from public.listening_rooms r
    join public.listening_members m on m.room_code = r.code
    where r.code = p_room_code and r.expires_at > now()
      and m.user_id = (select auth.uid()) and m.role = 'co_host'
      and m.last_seen_at > now() - interval '10 minutes');
$$;
revoke all on function public.is_jam_co_host(text)
  from public, anon;
grant execute on function public.is_jam_co_host(text)
  to authenticated;

-- Host makes/removes a co-host; counts only real changes.
create or replace function public.set_jam_room_role(
  p_room_code text, p_user_id uuid, p_role text)
returns boolean language plpgsql security definer
set search_path = '' as $$
declare
  v_host uuid;
  v_old text;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_roles_enabled() then
    raise exception 'Room roles are currently turned off';
  end if;
  if p_role not in ('member', 'co_host') then
    raise exception 'That role could not be saved';
  end if;
  select host_id into v_host from public.listening_rooms
  where code = p_room_code and expires_at > now();
  if v_host is null or v_host <> (select auth.uid()) then
    raise exception 'Only the host can change room roles';
  end if;
  if p_user_id = v_host then
    raise exception 'The host keeps the host role';
  end if;
  select role into v_old from public.listening_members
  where room_code = p_room_code and user_id = p_user_id;
  if v_old is null then
    raise exception 'That person is not in the room';
  end if;
  if v_old = p_role then return true; end if;
  update public.listening_members set role = p_role
  where room_code = p_room_code and user_id = p_user_id;
  if p_role = 'co_host' then
    perform public.bump_lifetime_stat('jam_co_hosts_made');
    perform public.bump_daily_stat('jam_co_hosts_made');
  else
    perform public.bump_lifetime_stat('jam_co_hosts_removed');
    perform public.bump_daily_stat('jam_co_hosts_removed');
  end if;
  return true;
end;
$$;
revoke all on function public.set_jam_room_role(text, uuid, text)
  from public, anon;
grant execute on function public.set_jam_room_role(text, uuid, text)
  to authenticated;

-- Co-hosts can end the room (toggle checked inside the helper).
drop policy if exists "Co-hosts end Jam rooms"
  on public.listening_rooms;
create policy "Co-hosts end Jam rooms"
  on public.listening_rooms for delete to authenticated
  using (public.is_jam_co_host(code));

-- Public/private: host or co-host (was host only).
create or replace function public.set_jam_room_visibility(
  p_code text, p_is_public boolean)
returns boolean language plpgsql security definer
set search_path = '' as $$
declare changed boolean;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_is_public and exists (select 1 from public.site_settings
      where key = 'jam_live_rooms_enabled' and value = 'false') then
    raise exception 'Live rooms are currently unavailable';
  end if;
  update public.listening_rooms
     set is_public = p_is_public
   where code = p_code and expires_at > now()
     and (host_id = auth.uid() or public.is_jam_co_host(p_code))
     and is_public is distinct from p_is_public;
  changed := found;
  if changed and p_is_public then
    perform public.bump_lifetime_stat('jam_rooms_made_public');
    perform public.bump_daily_stat('jam_rooms_made_public');
  end if;
  return exists (select 1 from public.listening_rooms
    where code = p_code and is_public = p_is_public
      and (host_id = auth.uid() or public.is_jam_co_host(p_code)));
end $$;
revoke all on function public.set_jam_room_visibility(text, boolean)
  from public, anon;
grant execute on function public.set_jam_room_visibility(text, boolean)
  to authenticated;

-- Host transfer: a present co-host is first in line; roles move
-- with the host (new host = host, old host = member, other
-- co-hosts keep their role).
create or replace function public.transfer_listening_host(
  p_room_code text)
returns boolean language plpgsql security definer
set search_path = public as $$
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
  if public.jam_roles_enabled()
     and exists (select 1 from public.listening_members
                 where room_code = p_room_code and role = 'co_host'
                   and last_seen_at > now() - interval '3 minutes')
     and not exists (select 1 from public.listening_members
                 where room_code = p_room_code
                   and user_id = (select auth.uid())
                   and role = 'co_host') then
    return false;
  end if;
  perform set_config('app.jam_role_bypass', '1', true);
  update public.listening_members set is_host = false,
    role = case when role = 'host' then 'member' else role end
  where room_code = p_room_code;
  update public.listening_members set is_host = true, role = 'host',
    last_seen_at = now()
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
revoke all on function public.transfer_listening_host(text)
  from public, anon;
grant execute on function public.transfer_listening_host(text)
  to authenticated;

create or replace function public.admin_jam_roles_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamCoHostsMade', public.lifetime_stat('jam_co_hosts_made'),
    'jamCoHostsMadeToday', public.daily_stat('jam_co_hosts_made'),
    'jamCoHostsRemoved', public.lifetime_stat('jam_co_hosts_removed'),
    'jamCoHostsNow', (select count(*) from public.listening_members m
      join public.listening_rooms r on r.code = m.room_code
      where m.role = 'co_host' and r.expires_at > now()));
end;
$$;
revoke all on function public.admin_jam_roles_stats()
  from public, anon;
grant execute on function public.admin_jam_roles_stats()
  to authenticated;

-- Equalise uses are counted by the page (count only).
create or replace function public.record_split_uneven_equalise()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_uneven_enabled',
                           'split_uneven_equalise_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_uneven_equalises');
  perform public.bump_daily_stat('split_uneven_equalises');
end;
$$;
revoke all on function public.record_split_uneven_equalise()
  from public, anon;
grant execute on function public.record_split_uneven_equalise()
  to authenticated;

create or replace function public.admin_split_uneven_equalise_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitUnevenEqualises',
      public.lifetime_stat('split_uneven_equalises'),
    'splitUnevenEqualisesToday',
      public.daily_stat('split_uneven_equalises'));
end;
$$;
revoke all on function public.admin_split_uneven_equalise_stats()
  from public, anon;
grant execute on function public.admin_split_uneven_equalise_stats()
  to authenticated;

notify pgrst, 'reload schema';
