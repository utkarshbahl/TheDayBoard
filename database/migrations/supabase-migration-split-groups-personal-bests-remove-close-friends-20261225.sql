-- v401: Split groups + Games personal bests, and Close friends
-- removed completely (owner decision: it took the whole People
-- space). Status/online visibility returns to normal for everyone:
-- presence RLS and profile_statuses go back to their pre-v399 form,
-- then every close-friends table/function/column/setting is dropped.

-- --- Close friends removal: restore normal visibility first -------
drop policy if exists "presence read authenticated" on public.user_presence;
create policy "presence read authenticated" on public.user_presence
  for select to authenticated using (true);

create or replace function public.profile_statuses(p_user_ids uuid[])
returns table (id uuid, status_emoji text, status_text text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_status_enabled' and value = 'false') then
    return;
  end if;
  return query
  select p.id, p.status_emoji, p.status_text
  from public.user_profiles p
  where p.id = any(coalesce(p_user_ids, array[]::uuid[]))
    and (p.status_emoji is not null or p.status_text is not null);
end;
$$;
revoke all on function public.profile_statuses(uuid[]) from public, anon;
grant execute on function public.profile_statuses(uuid[]) to authenticated;

-- Status guard back to the v371 form (no close-friends clause).
create or replace function public.guard_profile_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed boolean;
begin
  new.status_emoji := nullif(trim(coalesce(new.status_emoji, '')), '');
  new.status_text := nullif(
    trim(regexp_replace(coalesce(new.status_text, ''), '\s+', ' ', 'g')), '');
  if tg_op = 'INSERT' then
    v_changed := new.status_emoji is not null or new.status_text is not null;
  else
    v_changed := new.status_emoji is distinct from old.status_emoji
      or new.status_text is distinct from old.status_text;
  end if;
  if v_changed then
    if (new.status_emoji is not null or new.status_text is not null)
       and current_user = 'authenticated'
       and exists (select 1 from public.site_settings
                   where key = 'profile_status_enabled' and value = 'false') then
      raise exception 'Profile status is currently turned off';
    end if;
    new.status_updated_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_status()
  from public, anon, authenticated;

drop trigger if exists user_profiles_close_friends_event
  on public.user_profiles;
drop function if exists public.record_close_friends_visibility();
drop function if exists public.my_close_friends();
drop function if exists public.add_close_friend(text);
drop function if exists public.remove_close_friend(uuid);
drop function if exists public.set_close_friends_visibility(boolean);
drop function if exists public.record_close_friend_invite(uuid, text);
drop function if exists public.admin_close_friends_stats();
drop function if exists public.close_friends_can_see(uuid);
drop function if exists public.close_friends_enabled();
drop table if exists public.close_friends;
drop table if exists public.close_friend_daily;
alter table public.user_profiles
  drop column if exists close_friends_only;
delete from public.site_settings where key = 'close_friends_enabled';
delete from public.lifetime_stat_counters where stat_key in (
  'close_friends_added', 'close_friend_jam_invites',
  'close_friend_call_invites', 'close_friends_only_enabled');

-- --- Split groups ---------------------------------------------------
-- Named groups of linked @username members. A group expense is paid
-- by one member and split equally among the chosen members (default
-- everyone); every member sees the group's expenses, balances and
-- the settle-all summary. Writes are RPC-only; reads are member-only
-- RLS. Leaving/removing needs a settled (zero) group balance, so
-- nobody vanishes owing money; the creator may delete the group,
-- which removes its expenses/settlements for everyone (the UI says
-- so before confirming). Lifetime counters only ever grow.
insert into public.site_settings (key, value) values
  ('split_groups_enabled', 'true'),
  ('games_personal_bests_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.split_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.split_group_members (
  group_id uuid not null references public.split_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create table if not exists public.split_group_expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.split_groups(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  amount numeric(12,2) not null check (amount > 0),
  category text not null default 'Other',
  expense_date date not null default current_date,
  paid_by uuid not null,
  split_among uuid[] not null,
  people jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  check (paid_by = any (split_among)),
  check (coalesce(array_length(split_among, 1), 0) >= 1)
);
create table if not exists public.split_group_settlements (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.split_groups(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  from_user uuid not null,
  to_user uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index if not exists split_group_members_user_idx
  on public.split_group_members (user_id, group_id);
create index if not exists split_group_expenses_group_idx
  on public.split_group_expenses (group_id, expense_date desc);
create index if not exists split_group_settlements_group_idx
  on public.split_group_settlements (group_id, created_at desc);

create table if not exists public.split_group_daily (
  day date primary key,
  groups_created bigint not null default 0 check (groups_created >= 0),
  expenses_added bigint not null default 0 check (expenses_added >= 0),
  settlements bigint not null default 0 check (settlements >= 0),
  members_added bigint not null default 0 check (members_added >= 0)
);
alter table public.split_group_daily enable row level security;
revoke all on public.split_group_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_groups_created', 0),
  ('split_group_expenses', 0),
  ('split_group_settlements', 0),
  ('split_group_members_added', 0)
on conflict (stat_key) do nothing;

create or replace function public.split_groups_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key in ('split_groups_enabled', 'split_enabled')
      and value = 'false');
$$;
revoke all on function public.split_groups_enabled()
  from public, anon, authenticated;

-- Member check without RLS recursion (security definer).
create or replace function public.is_split_group_member(
  p_group uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = public as $$
  select exists (select 1 from public.split_group_members
    where group_id = p_group and user_id = p_user);
$$;
revoke all on function public.is_split_group_member(uuid, uuid)
  from public, anon;
grant execute on function public.is_split_group_member(uuid, uuid)
  to authenticated;

alter table public.split_groups enable row level security;
alter table public.split_group_members enable row level security;
alter table public.split_group_expenses enable row level security;
alter table public.split_group_settlements enable row level security;
revoke all on public.split_groups from public, anon;
revoke all on public.split_group_members from public, anon;
revoke all on public.split_group_expenses from public, anon;
revoke all on public.split_group_settlements from public, anon;
grant select on public.split_groups to authenticated;
grant select on public.split_group_members to authenticated;
grant select on public.split_group_expenses to authenticated;
grant select on public.split_group_settlements to authenticated;
revoke insert, update, delete on public.split_groups from authenticated;
revoke insert, update, delete on public.split_group_members from authenticated;
revoke insert, update, delete on public.split_group_expenses from authenticated;
revoke insert, update, delete on public.split_group_settlements from authenticated;
drop policy if exists "Split group members only" on public.split_groups;
create policy "Split group members only" on public.split_groups
  for select to authenticated
  using (public.is_split_group_member(id, (select auth.uid())));
drop policy if exists "Split group members only" on public.split_group_members;
create policy "Split group members only" on public.split_group_members
  for select to authenticated
  using (public.is_split_group_member(group_id, (select auth.uid())));
drop policy if exists "Split group members only" on public.split_group_expenses;
create policy "Split group members only" on public.split_group_expenses
  for select to authenticated
  using (public.is_split_group_member(group_id, (select auth.uid())));
drop policy if exists "Split group members only" on public.split_group_settlements;
create policy "Split group members only" on public.split_group_settlements
  for select to authenticated
  using (public.is_split_group_member(group_id, (select auth.uid())));

do $$
begin
  alter publication supabase_realtime add table public.split_groups;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.split_group_members;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.split_group_expenses;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.split_group_settlements;
exception when duplicate_object then null;
end $$;

-- Net balance of one person inside one group (positive = is owed).
create or replace function public.split_group_balance(
  p_group uuid, p_user uuid)
returns numeric language sql stable security definer
set search_path = public as $$
  select coalesce((
    select sum(case
      when e.paid_by = p_user
        then e.amount - e.amount / array_length(e.split_among, 1)
      when p_user = any (e.split_among)
        then - e.amount / array_length(e.split_among, 1)
      else 0 end)
    from public.split_group_expenses e where e.group_id = p_group), 0)
  + coalesce((
    select sum(case when s.from_user = p_user then s.amount
                    when s.to_user = p_user then -s.amount else 0 end)
    from public.split_group_settlements s where s.group_id = p_group), 0);
$$;
revoke all on function public.split_group_balance(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.split_group_bump(p_kind text)
returns void language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into public.split_group_daily (day, groups_created,
      expenses_added, settlements, members_added)
  values (ist_today,
    case when p_kind = 'group' then 1 else 0 end,
    case when p_kind = 'expense' then 1 else 0 end,
    case when p_kind = 'settlement' then 1 else 0 end,
    case when p_kind = 'member' then 1 else 0 end)
  on conflict (day) do update set
    groups_created = public.split_group_daily.groups_created
      + case when p_kind = 'group' then 1 else 0 end,
    expenses_added = public.split_group_daily.expenses_added
      + case when p_kind = 'expense' then 1 else 0 end,
    settlements = public.split_group_daily.settlements
      + case when p_kind = 'settlement' then 1 else 0 end,
    members_added = public.split_group_daily.members_added
      + case when p_kind = 'member' then 1 else 0 end;
  perform public.bump_lifetime_stat(case p_kind
    when 'group' then 'split_groups_created'
    when 'expense' then 'split_group_expenses'
    when 'settlement' then 'split_group_settlements'
    else 'split_group_members_added' end);
end; $$;
revoke all on function public.split_group_bump(text)
  from public, anon, authenticated;

-- Resolve @usernames to profile ids (exact, discoverable only is not
-- required for money groups: the creator typed the exact username,
-- same as adding a linked Split friend).
create or replace function public.create_split_group(
  p_name text, p_usernames text[])
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := trim(coalesce(p_name, ''));
  v_group uuid;
  v_ids uuid[];
  v_missing text[];
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception 'Group name must be 1-40 characters'; end if;
  select coalesce(array_agg(distinct p.id), '{}'),
         coalesce(array_agg(distinct lower(trim(u)))
           filter (where p.id is null), '{}')
    into v_ids, v_missing
  from unnest(coalesce(p_usernames, '{}')) as u
  left join public.user_profiles p
    on lower(p.username) = lower(trim(regexp_replace(u, '^@+', '')))
  where trim(u) <> '';
  if coalesce(array_length(v_missing, 1), 0) > 0 then
    raise exception 'No profile found for @%', v_missing[1]; end if;
  v_ids := array_remove(v_ids, v_me);
  if coalesce(array_length(v_ids, 1), 0) < 1 then
    raise exception 'Add at least one member by @username'; end if;
  if array_length(v_ids, 1) > 49 then
    raise exception 'A group can have at most 50 members'; end if;
  insert into public.split_groups (name, created_by)
  values (v_name, v_me) returning id into v_group;
  insert into public.split_group_members (group_id, user_id, added_by)
  select v_group, x, v_me from unnest(v_ids || v_me) as x;
  perform public.split_group_bump('group');
  perform public.bump_lifetime_stat(
    'split_group_members_added', array_length(v_ids, 1)::bigint);
  insert into public.split_group_daily (day, members_added)
  values ((now() at time zone 'Asia/Kolkata')::date,
          array_length(v_ids, 1))
  on conflict (day) do update set
    members_added = public.split_group_daily.members_added
      + array_length(v_ids, 1);
  return jsonb_build_object('status', 'created', 'groupId', v_group);
end; $$;
revoke all on function public.create_split_group(text, text[])
  from public, anon;
grant execute on function public.create_split_group(text, text[])
  to authenticated;

create or replace function public.add_split_group_member(
  p_group uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_person uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off'; end if;
  select created_by into v_creator from public.split_groups
  where id = p_group;
  if v_creator is null then raise exception 'Group not found'; end if;
  if v_creator <> v_me then
    raise exception 'Only the group creator can add members'; end if;
  select id into v_person from public.user_profiles
  where lower(username) = lower(trim(regexp_replace(
    coalesce(p_username, ''), '^@+', '')));
  if v_person is null then
    raise exception 'No profile found for that @username'; end if;
  if public.is_split_group_member(p_group, v_person) then
    return jsonb_build_object('status', 'already'); end if;
  if (select count(*) from public.split_group_members
      where group_id = p_group) >= 50 then
    raise exception 'A group can have at most 50 members'; end if;
  insert into public.split_group_members (group_id, user_id, added_by)
  values (p_group, v_person, v_me);
  perform public.split_group_bump('member');
  return jsonb_build_object('status', 'added');
end; $$;
revoke all on function public.add_split_group_member(uuid, text)
  from public, anon;
grant execute on function public.add_split_group_member(uuid, text)
  to authenticated;

-- Shared leave/remove core: zero balance required; creator leaving
-- hands over to the earliest remaining member; last member out
-- deletes the group.
create or replace function public.split_group_remove_person(
  p_group uuid, p_user uuid)
returns text language plpgsql security definer
set search_path = public as $$
declare v_creator uuid; v_next uuid;
begin
  if abs(public.split_group_balance(p_group, p_user)) > 0.005 then
    raise exception 'Settle the group balance first'; end if;
  select created_by into v_creator from public.split_groups
  where id = p_group;
  delete from public.split_group_members
  where group_id = p_group and user_id = p_user;
  select user_id into v_next from public.split_group_members
  where group_id = p_group order by created_at, user_id limit 1;
  if v_next is null then
    delete from public.split_groups where id = p_group;
    return 'deleted';
  end if;
  if v_creator = p_user then
    update public.split_groups set created_by = v_next
    where id = p_group;
  end if;
  return 'removed';
end; $$;
revoke all on function public.split_group_remove_person(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.leave_split_group(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group'; end if;
  -- Leaving always works, even while the feature toggle is off.
  return jsonb_build_object('status',
    public.split_group_remove_person(p_group, v_me));
end; $$;
revoke all on function public.leave_split_group(uuid) from public, anon;
grant execute on function public.leave_split_group(uuid) to authenticated;

create or replace function public.remove_split_group_member(
  p_group uuid, p_user uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_creator uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off'; end if;
  select created_by into v_creator from public.split_groups
  where id = p_group;
  if v_creator is null then raise exception 'Group not found'; end if;
  if v_creator <> v_me then
    raise exception 'Only the group creator can remove members'; end if;
  if p_user = v_me then
    raise exception 'Use Leave group to leave your own group'; end if;
  if not public.is_split_group_member(p_group, p_user) then
    raise exception 'That person is not in this group'; end if;
  return jsonb_build_object('status',
    public.split_group_remove_person(p_group, p_user));
end; $$;
revoke all on function public.remove_split_group_member(uuid, uuid)
  from public, anon;
grant execute on function public.remove_split_group_member(uuid, uuid)
  to authenticated;

create or replace function public.delete_split_group(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_creator uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  select created_by into v_creator from public.split_groups
  where id = p_group;
  if v_creator is null then raise exception 'Group not found'; end if;
  if v_creator <> v_me then
    raise exception 'Only the group creator can delete the group'; end if;
  delete from public.split_groups where id = p_group;
  return jsonb_build_object('status', 'deleted');
end; $$;
revoke all on function public.delete_split_group(uuid) from public, anon;
grant execute on function public.delete_split_group(uuid) to authenticated;

create or replace function public.add_split_group_expense(
  p_group uuid, p_title text, p_amount numeric, p_category text,
  p_paid_by uuid, p_split_among uuid[])
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_people jsonb;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off'; end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group'; end if;
  if char_length(trim(coalesce(p_title, ''))) < 1
     or char_length(trim(p_title)) > 80 then
    raise exception 'Enter what the expense was for'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a valid amount'; end if;
  if coalesce(array_length(p_split_among, 1), 0) < 1
     or not (p_paid_by = any (p_split_among)) then
    raise exception 'The payer must be part of the split'; end if;
  if exists (select 1 from unnest(p_split_among) as x
             where not public.is_split_group_member(p_group, x)) then
    raise exception 'Everyone in the split must be a group member'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', coalesce(p.display_name, '@' || p.username),
      'username', p.username, 'avatar_url', coalesce(p.avatar_url, ''))
      order by p.username), '[]'::jsonb)
    into v_people
  from public.user_profiles p where p.id = any (p_split_among);
  insert into public.split_group_expenses (group_id, created_by, title,
      amount, category, paid_by, split_among, people)
  values (p_group, v_me, trim(p_title), round(p_amount, 2),
      coalesce(nullif(trim(p_category), ''), 'Other'),
      p_paid_by, p_split_among, v_people)
  returning id into v_id;
  perform public.split_group_bump('expense');
  return jsonb_build_object('status', 'added', 'expenseId', v_id);
end; $$;
revoke all on function public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[]) from public, anon;
grant execute on function public.add_split_group_expense(
  uuid, text, numeric, text, uuid, uuid[]) to authenticated;

create or replace function public.delete_split_group_expense(p_expense uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_row record;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  select * into v_row from public.split_group_expenses
  where id = p_expense;
  if v_row is null then raise exception 'Expense not found'; end if;
  if v_row.created_by <> v_me and v_row.paid_by <> v_me then
    raise exception 'Only whoever added or paid for it can delete it';
  end if;
  delete from public.split_group_expenses where id = p_expense;
  return jsonb_build_object('status', 'deleted');
end; $$;
revoke all on function public.delete_split_group_expense(uuid)
  from public, anon;
grant execute on function public.delete_split_group_expense(uuid)
  to authenticated;

-- Record one settle-all transfer. Same rule as personal Split: only
-- the person who is owed the money marks it settled.
create or replace function public.settle_split_group_transfer(
  p_group uuid, p_from uuid, p_amount numeric)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.split_groups_enabled() then
    raise exception 'Split groups are currently turned off'; end if;
  if not public.is_split_group_member(p_group, v_me)
     or not public.is_split_group_member(p_group, p_from) then
    raise exception 'Both people must be in this group'; end if;
  if p_from = v_me then
    raise exception 'Only the person who is owed can mark it settled';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a valid amount'; end if;
  if public.split_group_balance(p_group, p_from) >= -0.005
     or public.split_group_balance(p_group, v_me) <= 0.005 then
    raise exception 'That balance is already settled'; end if;
  insert into public.split_group_settlements (group_id, created_by,
      from_user, to_user, amount)
  values (p_group, v_me, p_from, v_me, round(p_amount, 2));
  perform public.split_group_bump('settlement');
  return jsonb_build_object('status', 'settled');
end; $$;
revoke all on function public.settle_split_group_transfer(uuid, uuid, numeric)
  from public, anon;
grant execute on function public.settle_split_group_transfer(uuid, uuid, numeric)
  to authenticated;

-- Everything the Split page needs for my groups, in one call.
create or replace function public.my_split_groups()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', public.split_groups_enabled(),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'name', g.name, 'createdBy', g.created_by,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id,
            'name', coalesce(p.display_name, '@' || p.username),
            'username', p.username,
            'avatar_url', coalesce(p.avatar_url, ''))
            order by p.username)
          from public.split_group_members m
          join public.user_profiles p on p.id = m.user_id
          where m.group_id = g.id), '[]'::jsonb),
        'expenses', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', e.id, 'title', e.title, 'amount', e.amount,
            'category', e.category, 'date', e.expense_date,
            'paidBy', e.paid_by, 'splitAmong', e.split_among,
            'people', e.people, 'createdBy', e.created_by)
            order by e.expense_date desc, e.created_at desc)
          from public.split_group_expenses e
          where e.group_id = g.id), '[]'::jsonb),
        'settlements', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'fromUser', s.from_user, 'toUser', s.to_user,
            'amount', s.amount, 'date', s.created_at)
            order by s.created_at desc)
          from public.split_group_settlements s
          where s.group_id = g.id), '[]'::jsonb))
        order by g.created_at)
      from public.split_groups g
      where public.is_split_group_member(g.id, v_me)), '[]'::jsonb));
end; $$;
revoke all on function public.my_split_groups() from public, anon;
grant execute on function public.my_split_groups() to authenticated;

create or replace function public.admin_split_group_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'splitGroupsCreated', public.lifetime_stat('split_groups_created'),
    'splitGroupsToday', coalesce((select groups_created
      from public.split_group_daily where day = ist_today), 0),
    'splitGroupsNow', (select count(*) from public.split_groups),
    'splitGroupMembersNow', (select count(*) from public.split_group_members),
    'splitGroupExpenses', public.lifetime_stat('split_group_expenses'),
    'splitGroupExpensesToday', coalesce((select expenses_added
      from public.split_group_daily where day = ist_today), 0),
    'splitGroupSettlements', public.lifetime_stat('split_group_settlements'),
    'splitGroupSettlementsToday', coalesce((select settlements
      from public.split_group_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_split_group_stats() from public, anon;
grant execute on function public.admin_split_group_stats() to authenticated;

-- --- Games personal bests -------------------------------------------
-- Your best score + plays per game, from game_events. The stored
-- record only ever improves/grows (greatest plays, best score), so
-- cleaning old event detail can never shrink a personal best.
-- Reaction is lower-is-better; Blind Stop best = most wins, matching
-- the Admin game-wise boards.
create table if not exists public.game_personal_best_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null check (char_length(game) between 1 and 40),
  plays bigint not null default 0 check (plays >= 0),
  best_score numeric,
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);
alter table public.game_personal_best_records enable row level security;
revoke all on public.game_personal_best_records from public, anon;
grant select on public.game_personal_best_records to authenticated;
revoke insert, update, delete on public.game_personal_best_records
  from authenticated;
drop policy if exists "Own personal bests only"
  on public.game_personal_best_records;
create policy "Own personal bests only"
  on public.game_personal_best_records
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.games_personal_bests_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_personal_bests_enabled' and value = 'false');
$$;
revoke all on function public.games_personal_bests_enabled()
  from public, anon, authenticated;

create or replace function public.my_game_personal_bests()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_games jsonb;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.games_personal_bests_enabled() then
    raise exception 'Personal bests are currently turned off'; end if;
  with per_game as (
    select game, count(*)::bigint as plays,
      case when game = 'reaction'
             then min(score) filter (where score is not null and score < 9999)
           when game = 'stop'
             then count(*) filter (where won)::numeric
           else max(score) end as best
    from public.game_events where user_id = v_me group by game
  ), stored as (
    insert into public.game_personal_best_records (user_id, game, plays, best_score)
    select v_me, game, plays, best from per_game
    on conflict (user_id, game) do update set
      plays = greatest(public.game_personal_best_records.plays,
                       excluded.plays),
      best_score = case
        when excluded.game = 'reaction'
          then least(coalesce(public.game_personal_best_records.best_score,
                              excluded.best_score),
                     coalesce(excluded.best_score,
                              public.game_personal_best_records.best_score))
        else greatest(coalesce(public.game_personal_best_records.best_score,
                               excluded.best_score),
                      coalesce(excluded.best_score,
                               public.game_personal_best_records.best_score))
        end,
      updated_at = now()
    returning game, plays, best_score
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'game', game, 'plays', plays, 'best', best_score)
      order by game), '[]'::jsonb)
  into v_games from stored;
  -- Games whose events were cleaned still show their stored record.
  select coalesce(jsonb_agg(entry order by entry ->> 'game'), '[]'::jsonb)
  into v_games
  from (
    select jsonb_build_object('game', r.game, 'plays', r.plays,
             'best', r.best_score) as entry
    from public.game_personal_best_records r where r.user_id = v_me
  ) rows;
  return jsonb_build_object('games', v_games,
    'totalPlays', coalesce((select sum(plays)
      from public.game_personal_best_records where user_id = v_me), 0));
end; $$;
revoke all on function public.my_game_personal_bests() from public, anon;
grant execute on function public.my_game_personal_bests() to authenticated;

create or replace function public.admin_game_personal_best_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'bestPlayers', (select count(distinct user_id)
      from public.game_personal_best_records),
    'bestRecords', (select count(*) from public.game_personal_best_records),
    'bestPlays', coalesce((select sum(plays)
      from public.game_personal_best_records), 0),
    'bestPlaysToday', (select count(*) from public.game_events
      where (created_at at time zone 'Asia/Kolkata')::date = ist_today));
end; $$;
revoke all on function public.admin_game_personal_best_stats()
  from public, anon;
grant execute on function public.admin_game_personal_best_stats()
  to authenticated;

notify pgrst, 'reload schema';
