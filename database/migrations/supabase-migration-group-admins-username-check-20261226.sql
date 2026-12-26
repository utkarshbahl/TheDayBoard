-- Messages group admins + description (v420 BIG) and Profile live
-- @username availability check (v420 SMALL). The group creator can
-- make a member an admin; admins can rename the group, edit its
-- plain description and add/remove members (never the creator or
-- another admin). Member-only throughout; writes stay RPC-only.
-- Username checks record counts only, never which username was
-- checked. Lifetime totals are never decremented.

insert into public.site_settings (key, value) values
  ('private_message_group_admins_enabled', 'true'),
  ('profile_username_check_enabled', 'true')
on conflict (key) do nothing;

alter table public.direct_conversations
  add column if not exists group_description text;
alter table public.direct_conversations
  drop constraint if exists direct_conversations_group_description_check;
alter table public.direct_conversations
  add constraint direct_conversations_group_description_check check (
    group_description is null
    or char_length(trim(group_description)) between 1 and 240);

-- Widen member roles from creator/member to creator/admin/member.
do $$
declare v_name text;
begin
  select conname into v_name from pg_constraint
  where conrelid = 'public.conversation_members'::regclass
    and contype = 'c' and pg_get_constraintdef(oid) like '%role%';
  if v_name is not null then
    execute format('alter table public.conversation_members drop constraint %I', v_name);
  end if;
end;
$$;
alter table public.conversation_members
  add constraint conversation_members_role_check
  check (role in ('creator', 'admin', 'member'));

create table if not exists public.message_group_admin_daily (
  day date primary key,
  role_changes bigint not null default 0 check (role_changes >= 0),
  description_edits bigint not null default 0
    check (description_edits >= 0)
);
alter table public.message_group_admin_daily enable row level security;
revoke all on public.message_group_admin_daily
  from public, anon, authenticated;

create table if not exists public.profile_username_check_daily (
  day date primary key,
  checks bigint not null default 0 check (checks >= 0)
);
alter table public.profile_username_check_daily enable row level security;
revoke all on public.profile_username_check_daily
  from public, anon, authenticated;

-- Member-only state for the group panel: description, own role, and
-- whether roles/description are switched on.
create or replace function public.group_admin_state(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_role text; v_description text;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select m.role, c.group_description into v_role, v_description
  from public.conversation_members m
  join public.direct_conversations c
    on c.id = m.conversation_id and c.kind = 'group'
  where m.conversation_id = p_conversation_id and m.user_id = auth.uid();
  if v_role is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'description', coalesce(v_description, ''),
    'myRole', v_role,
    'enabled', not exists (select 1 from public.site_settings
      where key = 'private_message_group_admins_enabled'
        and value = 'false'));
end;
$$;
revoke all on function public.group_admin_state(uuid) from public, anon;
grant execute on function public.group_admin_state(uuid) to authenticated;

-- Only the creator changes roles, and only between admin and member.
create or replace function public.set_group_member_role(
  p_conversation_id uuid, p_user_id uuid, p_role text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_target_role text;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_groups_enabled',
                           'private_message_group_admins_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if p_role not in ('admin', 'member') or p_user_id = auth.uid() then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not exists (select 1 from public.conversation_members
                 where conversation_id = p_conversation_id
                   and user_id = auth.uid() and role = 'creator') then
    return jsonb_build_object('status', 'invalid');
  end if;
  select role into v_target_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = p_user_id;
  if v_target_role is null or v_target_role = 'creator' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_target_role = p_role then
    return jsonb_build_object('status', 'updated');
  end if;
  update public.conversation_members set role = p_role
  where conversation_id = p_conversation_id and user_id = p_user_id;
  insert into public.message_group_admin_daily (day, role_changes)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set role_changes = public.message_group_admin_daily.role_changes + 1;
  perform public.bump_lifetime_stat('message_group_role_changes');
  return jsonb_build_object('status', 'updated');
end;
$$;
revoke all on function public.set_group_member_role(uuid, uuid, text)
  from public, anon;
grant execute on function public.set_group_member_role(uuid, uuid, text)
  to authenticated;

-- Creator, or an admin while group admins are on, edits the plain
-- description. Empty text clears it. Length mirrors
-- MESSAGES.groups.roles.descriptionMaxLength in scripts/config.js.
create or replace function public.set_group_description(
  p_conversation_id uuid, p_description text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_description text := trim(coalesce(p_description, ''));
  v_role text;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_groups_enabled',
                           'private_message_group_admins_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if char_length(v_description) > 240 then
    return jsonb_build_object('status', 'invalid');
  end if;
  select role into v_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  if v_role not in ('creator', 'admin') then
    return jsonb_build_object('status', 'invalid');
  end if;
  update public.direct_conversations
  set group_description = nullif(v_description, '')
  where id = p_conversation_id and kind = 'group';
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.message_group_admin_daily (day, description_edits)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set description_edits =
      public.message_group_admin_daily.description_edits + 1;
  perform public.bump_lifetime_stat('message_group_description_edits');
  return jsonb_build_object('status', 'saved');
end;
$$;
revoke all on function public.set_group_description(uuid, text)
  from public, anon;
grant execute on function public.set_group_description(uuid, text)
  to authenticated;

-- Admins (while on) can also add members; creator always can.
create or replace function public.add_group_member(
  p_conversation_id uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_target uuid; v_role text; v_admins_on boolean;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_groups_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  select role into v_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  v_admins_on := not exists (select 1 from public.site_settings
    where key = 'private_message_group_admins_enabled'
      and value = 'false');
  if v_role <> 'creator' and not (v_admins_on and v_role = 'admin') then
    return jsonb_build_object('status', 'invalid');
  end if;
  select id into v_target from public.user_profiles
  where lower(username) = lower(trim(both '@' from coalesce(p_username, '')))
    and is_active = true and is_discoverable = true;
  if v_target is null then
    return jsonb_build_object('status', 'unknown');
  end if;
  if exists (select 1 from public.conversation_members
             where conversation_id = p_conversation_id
               and user_id = v_target) then
    return jsonb_build_object('status', 'already_member');
  end if;
  if (select count(*) from public.conversation_members
      where conversation_id = p_conversation_id) >= 50 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into public.conversation_members (conversation_id, user_id, role)
  values (p_conversation_id, v_target, 'member');
  return jsonb_build_object('status', 'added');
end;
$$;
revoke all on function public.add_group_member(uuid, text)
  from public, anon;
grant execute on function public.add_group_member(uuid, text)
  to authenticated;

-- Creator can remove admins/members; an admin can remove members
-- only. Nobody removes the creator or themselves here.
create or replace function public.remove_group_member(
  p_conversation_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare removed_count integer; v_role text; v_admins_on boolean;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_user_id = auth.uid() then
    return jsonb_build_object('status', 'invalid');
  end if;
  select role into v_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  v_admins_on := not exists (select 1 from public.site_settings
    where key = 'private_message_group_admins_enabled'
      and value = 'false');
  if v_role = 'creator' then
    delete from public.conversation_members
    where conversation_id = p_conversation_id and user_id = p_user_id
      and role in ('admin', 'member');
  elsif v_admins_on and v_role = 'admin' then
    delete from public.conversation_members
    where conversation_id = p_conversation_id and user_id = p_user_id
      and role = 'member';
  else
    return jsonb_build_object('status', 'invalid');
  end if;
  get diagnostics removed_count = row_count;
  if removed_count = 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'removed');
end;
$$;
revoke all on function public.remove_group_member(uuid, uuid)
  from public, anon;
grant execute on function public.remove_group_member(uuid, uuid)
  to authenticated;

-- Admins (while on) can also rename; creator always can.
create or replace function public.rename_group_conversation(
  p_conversation_id uuid, p_name text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_role text; v_admins_on boolean;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_groups_enabled'
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  if char_length(v_name) not between 1 and 60 then
    return jsonb_build_object('status', 'invalid_name');
  end if;
  select role into v_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  v_admins_on := not exists (select 1 from public.site_settings
    where key = 'private_message_group_admins_enabled'
      and value = 'false');
  if v_role <> 'creator' and not (v_admins_on and v_role = 'admin') then
    return jsonb_build_object('status', 'invalid');
  end if;
  update public.direct_conversations set group_name = v_name
  where id = p_conversation_id and kind = 'group';
  return jsonb_build_object('status', 'renamed');
end;
$$;
revoke all on function public.rename_group_conversation(uuid, text)
  from public, anon;
grant execute on function public.rename_group_conversation(uuid, text)
  to authenticated;

-- Creator leaving hands over to an admin first, then earliest member.
create or replace function public.leave_group_conversation(
  p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_role text; v_next uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  select role into v_role from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  if v_role is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  delete from public.conversation_members
  where conversation_id = p_conversation_id and user_id = auth.uid();
  if v_role = 'creator' then
    select user_id into v_next from public.conversation_members
    where conversation_id = p_conversation_id
    order by (role = 'admin') desc, joined_at, user_id limit 1;
    if v_next is null then
      delete from public.direct_conversations
      where id = p_conversation_id and kind = 'group';
      return jsonb_build_object('status', 'left_deleted');
    end if;
    update public.conversation_members set role = 'creator'
    where conversation_id = p_conversation_id and user_id = v_next;
    update public.direct_conversations set created_by = v_next
    where id = p_conversation_id;
  end if;
  return jsonb_build_object('status', 'left');
end;
$$;
revoke all on function public.leave_group_conversation(uuid)
  from public, anon;
grant execute on function public.leave_group_conversation(uuid)
  to authenticated;

-- Members list: creator, then admins, then members.
create or replace function public.list_group_members(
  p_conversation_id uuid)
returns table (
  user_id uuid, username text, display_name text, avatar_url text,
  role text, joined_at timestamptz, last_read_at timestamptz
)
language sql security definer set search_path = ''
as $$
  select m.user_id, p.username::text,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.avatar_url::text, m.role, m.joined_at, m.last_read_at
  from public.conversation_members m
  join public.user_profiles p on p.id = m.user_id
  where m.conversation_id = p_conversation_id
    and public.can_access_conversation(p_conversation_id)
    and exists (select 1 from public.direct_conversations c
                where c.id = p_conversation_id and c.kind = 'group')
  order by case m.role when 'creator' then 0 when 'admin' then 1
             else 2 end, p.username
$$;
revoke all on function public.list_group_members(uuid) from public, anon;
grant execute on function public.list_group_members(uuid) to authenticated;

create or replace function public.admin_message_group_admin_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupAdminsNow', (select count(*) from public.conversation_members
                       where role = 'admin'),
    'groupsWithDescription', (select count(*)
      from public.direct_conversations
      where kind = 'group' and group_description is not null),
    'groupRoleChanges',
      public.lifetime_stat('message_group_role_changes'),
    'groupRoleChangesToday', coalesce((select role_changes
      from public.message_group_admin_daily where day = ist_today), 0),
    'groupDescriptionEdits',
      public.lifetime_stat('message_group_description_edits'),
    'groupDescriptionEditsToday', coalesce((select description_edits
      from public.message_group_admin_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_message_group_admin_stats()
  from public, anon;
grant execute on function public.admin_message_group_admin_stats()
  to authenticated;

-- Count-only: which username was checked is never stored.
create or replace function public.record_profile_username_check()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_username_check_enabled'
               and value = 'false') then
    raise exception 'Username check is currently turned off';
  end if;
  insert into public.profile_username_check_daily (day, checks)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set checks = public.profile_username_check_daily.checks + 1;
  perform public.bump_lifetime_stat('profile_username_checks');
end;
$$;
revoke all on function public.record_profile_username_check()
  from public, anon;
grant execute on function public.record_profile_username_check()
  to authenticated;

create or replace function public.admin_profile_username_check_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'usernameChecks', public.lifetime_stat('profile_username_checks'),
    'usernameChecksToday', coalesce((select checks
      from public.profile_username_check_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_profile_username_check_stats()
  from public, anon;
grant execute on function public.admin_profile_username_check_stats()
  to authenticated;

notify pgrst, 'reload schema';
