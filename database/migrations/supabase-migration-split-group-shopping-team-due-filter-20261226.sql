-- Split group shopping list (v575 BIG) + Team assignments
-- due filter (v575 SMALL). Shopping: one shared list per
-- split group, members only. Members add items (name,
-- quantity text, optional estimated price, note), mark
-- bought (who bought it, optional actual price), unmark,
-- delete their own items (the group creator may delete
-- any), clear bought items, and convert the bought items
-- that have an actual price into ONE group expense. The
-- conversion inserts the expense row exactly as
-- add_split_group_expense does (same people snapshot,
-- split among the chosen members, equal shares, same
-- group counter bump), so balances only change by that
-- one new expense. Prices are integer paise, never
-- floats. Member-only RLS, writes RPC-only. No public
-- counts, ratings, reminders or shares. Due filter: a
-- plain All/Overdue/Today/This week filter in the team
-- assignments panel, worked out on the device from due
-- dates members already see; only a count of filter
-- uses is recorded, never which filter or assignment.
-- Lifetime counters only grow. Bounds mirror
-- SPLIT_GROUPS.shopping and
-- ACADEMICS.teamAssignments.dueFilter in config.js.

insert into public.site_settings (key, value) values
  ('split_group_shopping_enabled', 'true'),
  ('team_assignments_due_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_group_shopping_items_added', 0),
  ('split_group_shopping_items_bought', 0),
  ('split_group_shopping_converted_expenses', 0),
  ('split_group_shopping_converted_items', 0),
  ('team_assignment_due_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_group_shopping_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null
    references public.split_groups (id) on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(trim(name)) between 1 and 80),
  qty_text text not null default ''
    check (char_length(qty_text) <= 40),
  estimated_paise bigint
    check (estimated_paise between 1 and 100000000),
  note text not null default ''
    check (char_length(note) <= 200),
  bought_by uuid references auth.users (id)
    on delete set null,
  bought_at timestamptz,
  actual_paise bigint
    check (actual_paise between 1 and 100000000),
  converted_expense_id uuid
    references public.split_group_expenses (id)
    on delete set null,
  converted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((bought_by is null) = (bought_at is null)),
  check (actual_paise is null or bought_by is not null),
  check (converted_expense_id is null
    or bought_by is not null)
);
create index if not exists split_group_shopping_group_idx
  on public.split_group_shopping_items
    (group_id, bought_at, created_at, id);

alter table public.split_group_shopping_items
  enable row level security;
revoke all on public.split_group_shopping_items
  from public, anon, authenticated;
grant select on public.split_group_shopping_items
  to authenticated;
drop policy if exists "Split group shopping members only"
  on public.split_group_shopping_items;
create policy "Split group shopping members only"
  on public.split_group_shopping_items
  for select to authenticated
  using (public.is_split_group_member(
    group_id, (select auth.uid())));

create or replace function
  public.split_group_shopping_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_groups_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_group_shopping_enabled'
        and value = 'false');
$$;
revoke all on function public.split_group_shopping_enabled()
  from public, anon, authenticated;

create or replace function
  public.team_assignments_due_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.team_assignments_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'team_assignments_due_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.team_assignments_due_filter_enabled()
  from public, anon, authenticated;

-- Shopping items for every group you belong to, and
-- whether the feature is on. Items stay readable while
-- off so deleting your own still works; the page hides
-- the list when off.
create or replace function public.my_split_group_shopping()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.split_group_shopping_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id,
               'groupId', i.group_id,
               'name', i.name,
               'qty', i.qty_text,
               'estimatedPaise', i.estimated_paise,
               'note', i.note,
               'createdByUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.created_by), ''),
               'mine', i.created_by = v_me,
               'boughtById', i.bought_by,
               'boughtByUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.bought_by), ''),
               'boughtAt', i.bought_at,
               'actualPaise', i.actual_paise,
               'converted', i.converted_expense_id is not null,
               'createdAt', i.created_at)
             order by i.bought_at nulls first,
               i.created_at, i.id)
      from public.split_group_shopping_items i
      where public.is_split_group_member(i.group_id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_group_shopping()
  from public, anon;
grant execute on function public.my_split_group_shopping()
  to authenticated;

create or replace function public.add_split_group_shopping_item(
  p_group uuid, p_name text, p_qty text default '',
  p_estimated_paise bigint default null,
  p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_group_shopping_enabled() then
    raise exception 'Group shopping is currently turned off';
  end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group';
  end if;
  if char_length(trim(coalesce(p_name, ''))) < 1
     or char_length(trim(p_name)) > 80
     or char_length(coalesce(p_qty, '')) > 40
     or char_length(coalesce(p_note, '')) > 200
     or (p_estimated_paise is not null
       and (p_estimated_paise < 1
         or p_estimated_paise > 100000000)) then
    raise exception 'Check the item, quantity and price';
  end if;
  insert into public.split_group_shopping_items
    (group_id, created_by, name, qty_text,
     estimated_paise, note)
  values (p_group, v_me, trim(p_name),
    trim(coalesce(p_qty, '')), p_estimated_paise,
    trim(coalesce(p_note, '')))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'split_group_shopping_items_added');
  perform public.bump_daily_stat(
    'split_group_shopping_items_added');
  return jsonb_build_object('ok', true, 'itemId', v_id);
end;
$$;
revoke all on function public.add_split_group_shopping_item(
  uuid, text, text, bigint, text) from public, anon;
grant execute on function public.add_split_group_shopping_item(
  uuid, text, text, bigint, text) to authenticated;

-- Mark bought (records who, optional actual price in
-- paise) or unmark. Any member may do either on the
-- shared list; converted items are locked.
create or replace function
  public.set_split_group_shopping_bought(
    p_item uuid, p_bought boolean,
    p_actual_paise bigint default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item public.split_group_shopping_items;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_group_shopping_enabled() then
    raise exception 'Group shopping is currently turned off';
  end if;
  select * into v_item
  from public.split_group_shopping_items where id = p_item;
  if not found
     or not public.is_split_group_member(
       v_item.group_id, v_me) then
    raise exception 'You are not in this group';
  end if;
  if v_item.converted_expense_id is not null then
    raise exception 'That item is already in a group expense';
  end if;
  if coalesce(p_bought, false) then
    if p_actual_paise is not null
       and (p_actual_paise < 1
         or p_actual_paise > 100000000) then
      raise exception 'Check the actual price';
    end if;
    update public.split_group_shopping_items
    set bought_by = v_me, bought_at = now(),
        actual_paise = p_actual_paise,
        updated_at = now()
    where id = p_item;
    if v_item.bought_by is null then
      perform public.bump_lifetime_stat(
        'split_group_shopping_items_bought');
      perform public.bump_daily_stat(
        'split_group_shopping_items_bought');
    end if;
  else
    update public.split_group_shopping_items
    set bought_by = null, bought_at = null,
        actual_paise = null, updated_at = now()
    where id = p_item;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.set_split_group_shopping_bought(
    uuid, boolean, bigint) from public, anon;
grant execute on function
  public.set_split_group_shopping_bought(
    uuid, boolean, bigint) to authenticated;

-- Delete your own item, or any item if you created the
-- group (the existing group role pattern). Works while
-- the feature is off; a converted expense stays.
create or replace function
  public.delete_split_group_shopping_item(p_item uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_item public.split_group_shopping_items;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_item
  from public.split_group_shopping_items where id = p_item;
  if not found
     or not public.is_split_group_member(
       v_item.group_id, v_me) then
    raise exception 'You are not in this group';
  end if;
  if v_item.created_by <> v_me
     and not exists (select 1 from public.split_groups g
       where g.id = v_item.group_id
         and g.created_by = v_me) then
    raise exception 'Only whoever added it, or the group creator, can delete it';
  end if;
  delete from public.split_group_shopping_items
  where id = p_item;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_group_shopping_item(uuid)
  from public, anon;
grant execute on function
  public.delete_split_group_shopping_item(uuid)
  to authenticated;

-- Clear every bought item in the group (converted ones
-- too; their expense stays). Any member may clear.
create or replace function
  public.clear_split_group_shopping_bought(p_group uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_cleared integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_group_shopping_enabled() then
    raise exception 'Group shopping is currently turned off';
  end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group';
  end if;
  delete from public.split_group_shopping_items
  where group_id = p_group and bought_by is not null;
  get diagnostics v_cleared = row_count;
  return jsonb_build_object('ok', true,
    'cleared', v_cleared);
end;
$$;
revoke all on function
  public.clear_split_group_shopping_bought(uuid)
  from public, anon;
grant execute on function
  public.clear_split_group_shopping_bought(uuid)
  to authenticated;

-- Convert the bought items that have an actual price
-- into ONE group expense: the same row
-- add_split_group_expense inserts (people snapshot,
-- equal split among the chosen members, group counter
-- bump), totalled in integer paise. Converted items are
-- locked and never counted twice.
create or replace function
  public.convert_split_group_shopping(
    p_group uuid, p_title text, p_category text,
    p_paid_by uuid, p_split_among uuid[])
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_people jsonb;
  v_expense uuid;
  v_total_paise bigint;
  v_items integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_group_shopping_enabled() then
    raise exception 'Group shopping is currently turned off';
  end if;
  if not public.is_split_group_member(p_group, v_me) then
    raise exception 'You are not in this group';
  end if;
  if char_length(trim(coalesce(p_title, ''))) < 1
     or char_length(trim(p_title)) > 80 then
    raise exception 'Enter what the expense was for';
  end if;
  if coalesce(array_length(p_split_among, 1), 0) < 1
     or not (p_paid_by = any (p_split_among)) then
    raise exception 'The payer must be part of the split';
  end if;
  if exists (select 1 from unnest(p_split_among) as x
             where not public.is_split_group_member(
               p_group, x)) then
    raise exception 'Everyone in the split must be a group member';
  end if;
  select coalesce(sum(actual_paise), 0), count(*)
    into v_total_paise, v_items
  from public.split_group_shopping_items
  where group_id = p_group
    and bought_by is not null
    and actual_paise is not null
    and converted_expense_id is null;
  if v_items < 1 or v_total_paise < 1 then
    raise exception 'No bought items with an actual price to convert';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'name', coalesce(p.display_name, '@' || p.username),
      'username', p.username,
      'avatar_url', coalesce(p.avatar_url, ''))
      order by p.username), '[]'::jsonb)
    into v_people
  from public.user_profiles p
  where p.id = any (p_split_among);
  insert into public.split_group_expenses
    (group_id, created_by, title, amount, category,
     paid_by, split_among, people, shares)
  values (p_group, v_me, trim(p_title),
    v_total_paise::numeric / 100,
    coalesce(nullif(trim(p_category), ''), 'Other'),
    p_paid_by, p_split_among, v_people, null)
  returning id into v_expense;
  update public.split_group_shopping_items
  set converted_expense_id = v_expense,
      converted_at = now(), updated_at = now()
  where group_id = p_group
    and bought_by is not null
    and actual_paise is not null
    and converted_expense_id is null;
  perform public.split_group_bump('expense');
  perform public.bump_lifetime_stat(
    'split_group_shopping_converted_expenses');
  perform public.bump_daily_stat(
    'split_group_shopping_converted_expenses');
  perform public.bump_lifetime_stat(
    'split_group_shopping_converted_items', v_items);
  perform public.bump_daily_stat(
    'split_group_shopping_converted_items', now(), v_items);
  return jsonb_build_object('ok', true,
    'expenseId', v_expense, 'items', v_items,
    'totalPaise', v_total_paise);
end;
$$;
revoke all on function public.convert_split_group_shopping(
  uuid, text, text, uuid, uuid[]) from public, anon;
grant execute on function public.convert_split_group_shopping(
  uuid, text, text, uuid, uuid[]) to authenticated;

create or replace function
  public.admin_split_group_shopping_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupShoppingItemsAdded', public.lifetime_stat(
      'split_group_shopping_items_added'),
    'splitGroupShoppingItemsAddedToday', public.daily_stat(
      'split_group_shopping_items_added'),
    'splitGroupShoppingItemsBought', public.lifetime_stat(
      'split_group_shopping_items_bought'),
    'splitGroupShoppingItemsBoughtToday', public.daily_stat(
      'split_group_shopping_items_bought'),
    'splitGroupShoppingConvertedExpenses',
      public.lifetime_stat(
        'split_group_shopping_converted_expenses'),
    'splitGroupShoppingConvertedItems', public.lifetime_stat(
      'split_group_shopping_converted_items'),
    'splitGroupShoppingItemsNow', (
      select count(*) from public.split_group_shopping_items),
    'splitGroupShoppingNeededNow', (
      select count(*) from public.split_group_shopping_items
      where bought_by is null),
    'splitGroupShoppingBoughtNow', (
      select count(*) from public.split_group_shopping_items
      where bought_by is not null),
    'splitGroupShoppingGroupsNow', (
      select count(distinct group_id)
      from public.split_group_shopping_items));
end;
$$;
revoke all on function
  public.admin_split_group_shopping_stats()
  from public, anon;
grant execute on function
  public.admin_split_group_shopping_stats()
  to authenticated;

-- Team assignment read also says whether the due filter
-- is on (function recreated from v574 with that one
-- field added).
create or replace function public.my_team_assignments(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.team_assignments_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'team_assignment_views');
    perform public.bump_daily_stat('team_assignment_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'dueFilterEnabled',
      public.team_assignments_due_filter_enabled(),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id,
               'subject', a.subject,
               'title', a.title,
               'dueOn', a.due_on,
               'note', a.note,
               'isOwner', a.owner_id = v_me,
               'ownerUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = a.owner_id), ''),
               'createdAt', a.created_at,
               'updatedAt', a.updated_at,
               'members', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'username', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = m.user_id), ''),
                          'isOwner', m.is_owner,
                          'isMe', m.user_id = v_me)
                        order by m.is_owner desc,
                          m.joined_at, m.user_id)
                 from public.team_assignment_members m
                 where m.assignment_id = a.id), '[]'::jsonb),
               'subtasks', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', s.id,
                          'title', s.title,
                          'assigneeUsername', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = s.assignee_id), ''),
                          'dueOn', s.due_on,
                          'status', s.status,
                          'isCreator', s.created_by = v_me,
                          'createdAt', s.created_at)
                        order by s.created_at, s.id)
                 from public.team_assignment_subtasks s
                 where s.assignment_id = a.id), '[]'::jsonb),
               'comments', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', c.id,
                          'username', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = c.author_id), ''),
                          'isMe', c.author_id = v_me,
                          'body', c.body,
                          'createdAt', c.created_at)
                        order by c.created_at, c.id)
                 from public.team_assignment_comments c
                 where c.assignment_id = a.id), '[]'::jsonb))
             order by a.due_on, a.created_at, a.id)
      from public.team_assignments a
      where exists (
        select 1 from public.team_assignment_members m
        where m.assignment_id = a.id and m.user_id = v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_team_assignments(boolean)
  from public, anon;
grant execute on function public.my_team_assignments(boolean)
  to authenticated;

-- Count one due filter use; which filter was chosen is
-- never sent or recorded.
create or replace function
  public.record_team_assignment_due_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
      or not public.team_assignments_due_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'team_assignment_due_filter_uses');
  perform public.bump_daily_stat(
    'team_assignment_due_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_team_assignment_due_filter()
  from public, anon;
grant execute on function
  public.record_team_assignment_due_filter()
  to authenticated;

create or replace function
  public.admin_team_assignment_due_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'teamAssignmentDueFilterUses', public.lifetime_stat(
      'team_assignment_due_filter_uses'),
    'teamAssignmentDueFilterUsesToday', public.daily_stat(
      'team_assignment_due_filter_uses'));
end;
$$;
revoke all on function
  public.admin_team_assignment_due_filter_stats()
  from public, anon;
grant execute on function
  public.admin_team_assignment_due_filter_stats()
  to authenticated;
