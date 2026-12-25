-- Bus Live group + Bus stop favourites (v402).
-- Friends on the same bus: create a short-lived group (route +
-- destination stop), join by code or be invited by @username.
-- Members who are sharing Bus Live see each other (@username, live
-- position from the existing bus_live_shares row, no history) and a
-- rough ETA estimate to the destination stop is worked out on the
-- client from that live position. Groups auto-expire after 90
-- minutes (BUS_LIVE.expiryMs); the creator can end early, anyone
-- can leave. Writes are RPC-only; reads are member-only RLS.
-- Stop favourites live on the device (localStorage); only an
-- anonymous count of favourite adds is recorded for Admin, labelled
-- as adds. Lifetime counters only ever grow.
insert into public.site_settings (key, value) values
  ('bus_live_group_enabled', 'true'),
  ('bus_stop_favourites_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.bus_live_groups (
  id uuid primary key default gen_random_uuid(),
  code text not null check (char_length(code) between 4 and 12),
  route text not null check (char_length(trim(route)) between 1 and 80),
  destination_stop text not null
    check (char_length(trim(destination_stop)) between 1 and 60),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 minutes',
  ended_at timestamptz
);
create unique index if not exists bus_live_groups_active_code_idx
  on public.bus_live_groups (code) where ended_at is null;
create table if not exists public.bus_live_group_members (
  group_id uuid not null references public.bus_live_groups(id)
    on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists bus_live_group_members_user_idx
  on public.bus_live_group_members (user_id, group_id);

create table if not exists public.bus_live_group_daily (
  day date primary key,
  groups_created bigint not null default 0 check (groups_created >= 0),
  joins bigint not null default 0 check (joins >= 0),
  invites bigint not null default 0 check (invites >= 0),
  favourite_adds bigint not null default 0 check (favourite_adds >= 0)
);
alter table public.bus_live_group_daily enable row level security;
revoke all on public.bus_live_group_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_live_groups_created', 0),
  ('bus_live_group_joins', 0),
  ('bus_live_group_invites', 0),
  ('bus_stop_favourite_adds', 0)
on conflict (stat_key) do nothing;

create or replace function public.bus_live_group_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_live_group_enabled' and value = 'false');
$$;
revoke all on function public.bus_live_group_enabled()
  from public, anon, authenticated;

create or replace function public.bus_stop_favourites_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_stop_favourites_enabled' and value = 'false');
$$;
revoke all on function public.bus_stop_favourites_enabled()
  from public, anon, authenticated;

-- Member check without RLS recursion (security definer).
create or replace function public.is_bus_live_group_member(
  p_group uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = public as $$
  select exists (select 1 from public.bus_live_group_members
    where group_id = p_group and user_id = p_user);
$$;
revoke all on function public.is_bus_live_group_member(uuid, uuid)
  from public, anon;
grant execute on function public.is_bus_live_group_member(uuid, uuid)
  to authenticated;

alter table public.bus_live_groups enable row level security;
alter table public.bus_live_group_members enable row level security;
revoke all on public.bus_live_groups from public, anon;
revoke all on public.bus_live_group_members from public, anon;
grant select on public.bus_live_groups to authenticated;
grant select on public.bus_live_group_members to authenticated;
revoke insert, update, delete on public.bus_live_groups from authenticated;
revoke insert, update, delete on public.bus_live_group_members
  from authenticated;
drop policy if exists "Bus group members only" on public.bus_live_groups;
create policy "Bus group members only" on public.bus_live_groups
  for select to authenticated
  using (public.is_bus_live_group_member(id, (select auth.uid())));
drop policy if exists "Bus group members only"
  on public.bus_live_group_members;
create policy "Bus group members only" on public.bus_live_group_members
  for select to authenticated
  using (public.is_bus_live_group_member(group_id, (select auth.uid())));

create or replace function public.bus_live_group_bump(p_kind text)
returns void language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into public.bus_live_group_daily
    (day, groups_created, joins, invites, favourite_adds)
  values (ist_today,
    case when p_kind = 'group' then 1 else 0 end,
    case when p_kind = 'join' then 1 else 0 end,
    case when p_kind = 'invite' then 1 else 0 end,
    case when p_kind = 'favourite' then 1 else 0 end)
  on conflict (day) do update set
    groups_created = public.bus_live_group_daily.groups_created
      + case when p_kind = 'group' then 1 else 0 end,
    joins = public.bus_live_group_daily.joins
      + case when p_kind = 'join' then 1 else 0 end,
    invites = public.bus_live_group_daily.invites
      + case when p_kind = 'invite' then 1 else 0 end,
    favourite_adds = public.bus_live_group_daily.favourite_adds
      + case when p_kind = 'favourite' then 1 else 0 end;
  perform public.bump_lifetime_stat(case p_kind
    when 'group' then 'bus_live_groups_created'
    when 'join' then 'bus_live_group_joins'
    when 'invite' then 'bus_live_group_invites'
    else 'bus_stop_favourite_adds' end);
end; $$;
revoke all on function public.bus_live_group_bump(text)
  from public, anon, authenticated;

-- The caller's current active group, if any (one at a time).
create or replace function public.my_active_bus_live_group(p_me uuid)
returns uuid language sql stable security definer
set search_path = public as $$
  select g.id from public.bus_live_groups g
  join public.bus_live_group_members m on m.group_id = g.id
  where m.user_id = p_me and g.ended_at is null
    and g.expires_at > now()
  order by g.created_at desc limit 1;
$$;
revoke all on function public.my_active_bus_live_group(uuid)
  from public, anon, authenticated;

create or replace function public.create_bus_live_group(
  p_route text, p_destination_stop text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_route text := trim(coalesce(p_route, ''));
  v_stop text := trim(coalesce(p_destination_stop, ''));
  v_code text;
  v_group uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.bus_live_group_enabled() then
    raise exception 'Bus groups are currently turned off'; end if;
  if char_length(v_route) < 1 or char_length(v_route) > 80
     or char_length(v_stop) < 1 or char_length(v_stop) > 60 then
    raise exception 'Pick a route and a destination stop'; end if;
  if public.my_active_bus_live_group(v_me) is not null then
    raise exception 'Leave your current bus group first'; end if;
  loop
    v_try := v_try + 1;
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',
      1 + floor(random() * 31)::integer, 1), '')
    into v_code from generate_series(1, 6);
    begin
      insert into public.bus_live_groups
        (code, route, destination_stop, created_by)
      values (v_code, v_route, v_stop, v_me)
      returning id into v_group;
      exit;
    exception when unique_violation then
      if v_try >= 10 then raise; end if;
    end;
  end loop;
  insert into public.bus_live_group_members (group_id, user_id, invited_by)
  values (v_group, v_me, v_me);
  perform public.bus_live_group_bump('group');
  return jsonb_build_object('status', 'created',
    'groupId', v_group, 'code', v_code);
end; $$;
revoke all on function public.create_bus_live_group(text, text)
  from public, anon;
grant execute on function public.create_bus_live_group(text, text)
  to authenticated;

create or replace function public.join_bus_live_group(p_code text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_group uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.bus_live_group_enabled() then
    raise exception 'Bus groups are currently turned off'; end if;
  select id into v_group from public.bus_live_groups
  where code = upper(trim(coalesce(p_code, '')))
    and ended_at is null and expires_at > now();
  if v_group is null then
    raise exception 'No live bus group with that code'; end if;
  if public.is_bus_live_group_member(v_group, v_me) then
    return jsonb_build_object('status', 'already', 'groupId', v_group);
  end if;
  if public.my_active_bus_live_group(v_me) is not null then
    raise exception 'Leave your current bus group first'; end if;
  if (select count(*) from public.bus_live_group_members
      where group_id = v_group) >= 20 then
    raise exception 'This bus group is full'; end if;
  insert into public.bus_live_group_members (group_id, user_id)
  values (v_group, v_me);
  perform public.bus_live_group_bump('join');
  return jsonb_build_object('status', 'joined', 'groupId', v_group);
end; $$;
revoke all on function public.join_bus_live_group(text) from public, anon;
grant execute on function public.join_bus_live_group(text) to authenticated;

-- Invite by exact @username: the person is added straight away and
-- sees the group here next time they open Bus (no message is sent).
create or replace function public.invite_bus_live_group(
  p_group uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_person uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.bus_live_group_enabled() then
    raise exception 'Bus groups are currently turned off'; end if;
  if not exists (select 1 from public.bus_live_groups
      where id = p_group and ended_at is null and expires_at > now()) then
    raise exception 'This bus group has ended'; end if;
  if not public.is_bus_live_group_member(p_group, v_me) then
    raise exception 'You are not in this bus group'; end if;
  select id into v_person from public.user_profiles
  where lower(username) = lower(trim(regexp_replace(
    coalesce(p_username, ''), '^@+', '')));
  if v_person is null then
    raise exception 'No profile found for that @username'; end if;
  if public.is_bus_live_group_member(p_group, v_person) then
    return jsonb_build_object('status', 'already'); end if;
  if public.my_active_bus_live_group(v_person) is not null then
    raise exception 'That person is already in a bus group'; end if;
  if (select count(*) from public.bus_live_group_members
      where group_id = p_group) >= 20 then
    raise exception 'This bus group is full'; end if;
  insert into public.bus_live_group_members (group_id, user_id, invited_by)
  values (p_group, v_person, v_me);
  perform public.bus_live_group_bump('invite');
  return jsonb_build_object('status', 'invited');
end; $$;
revoke all on function public.invite_bus_live_group(uuid, text)
  from public, anon;
grant execute on function public.invite_bus_live_group(uuid, text)
  to authenticated;

-- Leaving always works, even while the toggle is off. The creator
-- leaving ends the group for everyone (same as End group).
create or replace function public.leave_bus_live_group(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.is_bus_live_group_member(p_group, v_me) then
    raise exception 'You are not in this bus group'; end if;
  select created_by into v_creator from public.bus_live_groups
  where id = p_group;
  if v_creator = v_me then
    update public.bus_live_groups set ended_at = now()
    where id = p_group and ended_at is null;
    return jsonb_build_object('status', 'ended');
  end if;
  delete from public.bus_live_group_members
  where group_id = p_group and user_id = v_me;
  return jsonb_build_object('status', 'left');
end; $$;
revoke all on function public.leave_bus_live_group(uuid) from public, anon;
grant execute on function public.leave_bus_live_group(uuid) to authenticated;

create or replace function public.end_bus_live_group(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  select created_by into v_creator from public.bus_live_groups
  where id = p_group;
  if v_creator is null then raise exception 'Bus group not found'; end if;
  if v_creator <> v_me then
    raise exception 'Only the group creator can end the group'; end if;
  update public.bus_live_groups set ended_at = now()
  where id = p_group and ended_at is null;
  return jsonb_build_object('status', 'ended');
end; $$;
revoke all on function public.end_bus_live_group(uuid) from public, anon;
grant execute on function public.end_bus_live_group(uuid) to authenticated;

-- My active group with members (@username) and each member's live
-- Bus Live position while they are sharing (existing shares only,
-- nothing extra stored). Member-only: non-members get no group.
create or replace function public.my_bus_live_group()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_group uuid;
  v_result jsonb;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  v_group := public.my_active_bus_live_group(v_me);
  if v_group is null then
    return jsonb_build_object('group', null); end if;
  select jsonb_build_object(
    'id', g.id, 'code', g.code, 'route', g.route,
    'destinationStop', g.destination_stop,
    'createdBy', g.created_by, 'expiresAt', g.expires_at,
    'isCreator', g.created_by = v_me,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', m.user_id,
        'username', p.username,
        'isCreator', m.user_id = g.created_by,
        'isMe', m.user_id = v_me,
        'latitude', s.latitude, 'longitude', s.longitude,
        'shareRoute', s.route, 'updatedAt', s.updated_at)
        order by (m.user_id = g.created_by) desc, p.username)
      from public.bus_live_group_members m
      join public.user_profiles p on p.id = m.user_id
      left join public.bus_live_shares s
        on s.user_id = m.user_id and s.expires_at > now()
      where m.group_id = g.id), '[]'::jsonb))
  into v_result
  from public.bus_live_groups g where g.id = v_group;
  return jsonb_build_object('group', v_result);
end; $$;
revoke all on function public.my_bus_live_group() from public, anon;
grant execute on function public.my_bus_live_group() to authenticated;

create or replace function public.admin_bus_live_group_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
      is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busGroupsCreated', public.lifetime_stat('bus_live_groups_created'),
    'busGroupsToday', coalesce((select groups_created
      from public.bus_live_group_daily where day = ist_today), 0),
    'busGroupsLive', (select count(*) from public.bus_live_groups
      where ended_at is null and expires_at > now()),
    'busGroupMembersLive', (select count(*)
      from public.bus_live_group_members m
      join public.bus_live_groups g on g.id = m.group_id
      where g.ended_at is null and g.expires_at > now()),
    'busGroupJoins', public.lifetime_stat('bus_live_group_joins'),
    'busGroupJoinsToday', coalesce((select joins
      from public.bus_live_group_daily where day = ist_today), 0),
    'busGroupInvites', public.lifetime_stat('bus_live_group_invites'),
    'busGroupInvitesToday', coalesce((select invites
      from public.bus_live_group_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_bus_live_group_stats()
  from public, anon;
grant execute on function public.admin_bus_live_group_stats()
  to authenticated;

-- Stop favourites are stored on the device; this only counts adds
-- (anonymous) so Admin can see use. It cannot see current local
-- favourites or removals, and the Admin labels say so.
create or replace function public.record_bus_stop_favourite()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required'; end if;
  if not public.bus_stop_favourites_enabled() then
    return jsonb_build_object('status', 'off'); end if;
  perform public.bus_live_group_bump('favourite');
  return jsonb_build_object('status', 'recorded');
end; $$;
revoke all on function public.record_bus_stop_favourite()
  from public, anon;
grant execute on function public.record_bus_stop_favourite()
  to authenticated;

create or replace function public.admin_bus_stop_favourite_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
      is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busFavouriteAdds', public.lifetime_stat('bus_stop_favourite_adds'),
    'busFavouriteAddsToday', coalesce((select favourite_adds
      from public.bus_live_group_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_bus_stop_favourite_stats()
  from public, anon;
grant execute on function public.admin_bus_stop_favourite_stats()
  to authenticated;

notify pgrst, 'reload schema';
