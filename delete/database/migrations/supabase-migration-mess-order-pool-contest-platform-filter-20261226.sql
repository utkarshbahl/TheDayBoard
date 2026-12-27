-- Mess group order pooling (v587 BIG) + Coding contest
-- team platform filter (v587 SMALL). Order pools:
-- signed-in Mess panel; create a pool (place, title,
-- order-by date/time, note), invite by @username or
-- join by code, members add/edit/delete their own
-- items (name, quantity, price each in integer paise),
-- organiser locks, marks ordered then delivered, and
-- converts a delivered pool into ONE shared Split
-- expense (split_shared_expenses) with uneven shares
-- exactly in paise: each member owes their own item
-- total, payer selectable among joined members. The
-- existing Split balance logic reads those shares, so
-- nothing is forked. Member-only details (invitee sees
-- the pool basics, items are joined-member-only),
-- blocked excluded for invites and code joins,
-- @username labels, no payment, ratings, reminders or
-- public aggregate counts. Filter: plain All plus the
-- central platforms present in own/invited teams,
-- composing with lists + search; only a count of uses
-- is recorded. Lifetime counters only grow. Bounds
-- mirror MESS_MENU.orderPool and
-- CODING.contestTeams.platformFilter.

insert into public.site_settings (key, value) values
  ('mess_order_pool_enabled', 'true'),
  ('coding_contest_teams_platform_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_order_pools_created', 0),
  ('mess_order_pool_invites', 0),
  ('mess_order_pool_joins', 0),
  ('mess_order_pool_items', 0),
  ('mess_order_pools_locked', 0),
  ('mess_order_pools_ordered', 0),
  ('mess_order_pools_delivered', 0),
  ('mess_order_pools_converted', 0),
  ('mess_order_pool_views', 0),
  ('coding_contest_team_platform_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_order_pools (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  organiser_id uuid not null
    references public.user_profiles (id) on delete cascade,
  place text not null
    check (char_length(btrim(place)) between 1 and 80),
  title text not null
    check (char_length(btrim(title)) between 1 and 80),
  note text not null default ''
    check (char_length(note) <= 300),
  order_by timestamptz not null,
  status text not null default 'open' check (status in (
    'open', 'locked', 'ordered', 'delivered',
    'converted', 'cancelled')),
  converted_expense_id uuid
    references public.split_shared_expenses (id)
    on delete set null,
  converted_payer_id uuid
    references public.user_profiles (id) on delete set null,
  converted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mess_order_pools_organiser_idx
  on public.mess_order_pools (organiser_id, created_at desc);

create table if not exists public.mess_order_pool_members (
  pool_id uuid not null
    references public.mess_order_pools (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  status text not null default 'invited' check (status in (
    'invited', 'joined', 'declined', 'left', 'removed')),
  invited_by uuid
    references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pool_id, user_id)
);
create index if not exists mess_order_pool_members_user_idx
  on public.mess_order_pool_members
    (user_id, status, created_at desc);

create table if not exists public.mess_order_pool_items (
  id uuid primary key default gen_random_uuid(),
  pool_id uuid not null
    references public.mess_order_pools (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  qty integer not null check (qty between 1 and 99),
  price_paise bigint not null
    check (price_paise between 1 and 10000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mess_order_pool_items_pool_idx
  on public.mess_order_pool_items (pool_id, created_at);

alter table public.mess_order_pools
  enable row level security;
revoke all on public.mess_order_pools
  from public, anon, authenticated;
grant select on public.mess_order_pools to authenticated;
alter table public.mess_order_pool_members
  enable row level security;
revoke all on public.mess_order_pool_members
  from public, anon, authenticated;
grant select on public.mess_order_pool_members
  to authenticated;
alter table public.mess_order_pool_items
  enable row level security;
revoke all on public.mess_order_pool_items
  from public, anon, authenticated;
grant select on public.mess_order_pool_items
  to authenticated;

-- Security-definer helpers keep RLS non-recursive.
create or replace function
  public.mess_order_pool_visible(p_pool uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.mess_order_pool_members m
    where m.pool_id = p_pool
      and m.user_id = (select auth.uid())
      and m.status in ('invited', 'joined'));
$$;
revoke all on function public.mess_order_pool_visible(uuid)
  from public, anon, authenticated;
grant execute on function public.mess_order_pool_visible(uuid)
  to authenticated;

create or replace function
  public.mess_order_pool_member(p_pool uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.mess_order_pool_members m
    where m.pool_id = p_pool
      and m.user_id = (select auth.uid())
      and m.status = 'joined');
$$;
revoke all on function public.mess_order_pool_member(uuid)
  from public, anon, authenticated;
grant execute on function public.mess_order_pool_member(uuid)
  to authenticated;

drop policy if exists "Order pools member invitee"
  on public.mess_order_pools;
create policy "Order pools member invitee"
  on public.mess_order_pools
  for select to authenticated
  using (public.mess_order_pool_visible(id));
drop policy if exists "Order pool members visible"
  on public.mess_order_pool_members;
create policy "Order pool members visible"
  on public.mess_order_pool_members
  for select to authenticated
  using (public.mess_order_pool_visible(pool_id));
drop policy if exists "Order pool items members"
  on public.mess_order_pool_items;
create policy "Order pool items members"
  on public.mess_order_pool_items
  for select to authenticated
  using (public.mess_order_pool_member(pool_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'mess_order_pools') then
    alter publication supabase_realtime
      add table public.mess_order_pools;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_order_pool_members') then
    alter publication supabase_realtime
      add table public.mess_order_pool_members;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_order_pool_items') then
    alter publication supabase_realtime
      add table public.mess_order_pool_items;
  end if;
end $$;

create or replace function public.mess_order_pool_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'mess_order_pool_enabled'
      and value = 'false');
$$;
revoke all on function public.mess_order_pool_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_contest_team_platform_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_contest_teams_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_contest_teams_platform_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_contest_team_platform_filter_enabled()
  from public, anon, authenticated;

-- Panel read: only pools I organise, joined, or am
-- invited to. Invites from people blocked either way
-- are excluded. Items and totals only for joined
-- members; the join code only for organiser/members.
create or replace function
  public.my_mess_order_pools(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.mess_order_pool_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'mess_order_pool_views');
    perform public.bump_daily_stat(
      'mess_order_pool_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'pools', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'code', case when mine.status = 'joined'
            then p.code else '' end,
          'place', p.place, 'title', p.title,
          'note', p.note, 'orderBy', p.order_by,
          'status', p.status,
          'organiserUsername', coalesce(op.username, ''),
          'mine', p.organiser_id = v_me,
          'myStatus', mine.status,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', coalesce(mp.username, ''),
                'status', m.status,
                'isOrganiser', m.user_id = p.organiser_id,
                'totalPaise', case
                  when mine.status <> 'joined' then 0
                  else coalesce((
                    select sum(i.qty * i.price_paise)
                    from public.mess_order_pool_items i
                    where i.pool_id = p.id
                      and i.user_id = m.user_id), 0) end)
              order by (m.user_id = p.organiser_id) desc,
                m.created_at, m.user_id)
            from public.mess_order_pool_members m
            join public.user_profiles mp on mp.id = m.user_id
            where m.pool_id = p.id
              and m.status in ('invited', 'joined')),
            '[]'::jsonb),
          'items', case when mine.status <> 'joined'
            then '[]'::jsonb
            else coalesce((
              select jsonb_agg(jsonb_build_object(
                  'id', i.id,
                  'username', coalesce(ip.username, ''),
                  'mine', i.user_id = v_me,
                  'name', i.name, 'qty', i.qty,
                  'pricePaise', i.price_paise)
                order by i.created_at, i.id)
              from public.mess_order_pool_items i
              join public.user_profiles ip
                on ip.id = i.user_id
              where i.pool_id = p.id), '[]'::jsonb) end,
          'totalPaise', case when mine.status <> 'joined'
            then 0
            else coalesce((
              select sum(i.qty * i.price_paise)
              from public.mess_order_pool_items i
              where i.pool_id = p.id), 0) end,
          'myTotalPaise', coalesce((
            select sum(i.qty * i.price_paise)
            from public.mess_order_pool_items i
            where i.pool_id = p.id and i.user_id = v_me), 0),
          'converted', p.converted_expense_id is not null,
          'createdAt', p.created_at)
        order by p.order_by, p.created_at desc, p.id)
      from public.mess_order_pools p
      join public.mess_order_pool_members mine
        on mine.pool_id = p.id and mine.user_id = v_me
        and mine.status in ('invited', 'joined')
      join public.user_profiles op on op.id = p.organiser_id
      where not (mine.status = 'invited' and exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_me
               and b.blocked_id = p.organiser_id)
           or (b.blocker_id = p.organiser_id
               and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_mess_order_pools(boolean)
  from public, anon;
grant execute on function public.my_mess_order_pools(boolean)
  to authenticated;

create or replace function
  public.create_mess_order_pool(
    p_place text, p_title text,
    p_order_by timestamptz, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
  v_code text;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_order_pool_enabled()
     or char_length(btrim(coalesce(p_place, '')))
          not between 1 and 80
     or char_length(btrim(coalesce(p_title, '')))
          not between 1 and 80
     or char_length(btrim(coalesce(p_note, ''))) > 300
     or p_order_by is null
     or p_order_by <= now()
     or p_order_by > now() + interval '30 days'
     or (select count(*) from public.mess_order_pools p
         where p.organiser_id = v_me
           and p.status in ('open', 'locked', 'ordered'))
          >= 20
  then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    select string_agg(substr(
      'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
      1 + floor(random() * 31)::integer, 1), '')
      into v_code
      from generate_series(1, 6);
    begin
      insert into public.mess_order_pools (
        code, organiser_id, place, title, note, order_by)
      values (v_code, v_me, btrim(p_place),
        btrim(p_title), btrim(coalesce(p_note, '')),
        p_order_by)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.mess_order_pool_members (
    pool_id, user_id, status, invited_by)
  values (v_id, v_me, 'joined', v_me);
  perform public.bump_lifetime_stat(
    'mess_order_pools_created');
  perform public.bump_daily_stat(
    'mess_order_pools_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_mess_order_pool(
  text, text, timestamptz, text) from public, anon;
grant execute on function public.create_mess_order_pool(
  text, text, timestamptz, text) to authenticated;

-- Organiser invites by @username while the pool is
-- open. Capacity counts invited + joined against the
-- central cap of 30. Re-inviting someone who declined,
-- left or was removed reopens their row. Blocked
-- either way is excluded.
create or replace function
  public.invite_mess_order_pool_member(
    p_pool_id uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pool public.mess_order_pools%rowtype;
  v_user uuid;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_pool from public.mess_order_pools
    where id = p_pool_id for update;
  select p.id into v_user from public.user_profiles p
    where lower(p.username) =
            lower(btrim(coalesce(p_username, '')))
      and p.is_active = true and p.is_discoverable = true;
  select status into v_status
    from public.mess_order_pool_members
    where pool_id = p_pool_id and user_id = v_user;
  if v_pool.id is null or v_pool.organiser_id <> v_me
     or v_pool.status <> 'open'
     or not public.mess_order_pool_enabled()
     or v_user is null or v_user = v_me
     or v_status in ('invited', 'joined')
     or (select count(*)
         from public.mess_order_pool_members m
         where m.pool_id = p_pool_id
           and m.status in ('invited', 'joined')) >= 30
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_user)
             or (b.blocker_id = v_user
                 and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.mess_order_pool_members (
    pool_id, user_id, status, invited_by)
  values (p_pool_id, v_user, 'invited', v_me)
  on conflict (pool_id, user_id) do update
    set status = 'invited',
        invited_by = excluded.invited_by,
        updated_at = now();
  perform public.bump_lifetime_stat(
    'mess_order_pool_invites');
  perform public.bump_daily_stat(
    'mess_order_pool_invites');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.invite_mess_order_pool_member(uuid, text)
  from public, anon;
grant execute on function
  public.invite_mess_order_pool_member(uuid, text)
  to authenticated;

-- Join an open pool by its code. Blocked with the
-- organiser either way is excluded; capacity applies.
create or replace function
  public.join_mess_order_pool(p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pool public.mess_order_pools%rowtype;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_pool from public.mess_order_pools
    where upper(code) = upper(btrim(coalesce(p_code, '')))
    for update;
  select status into v_status
    from public.mess_order_pool_members
    where pool_id = v_pool.id and user_id = v_me;
  if v_pool.id is null or v_pool.status <> 'open'
     or not public.mess_order_pool_enabled()
     or v_status = 'joined'
     or (v_status is null or v_status <> 'invited')
        and (select count(*)
             from public.mess_order_pool_members m
             where m.pool_id = v_pool.id
               and m.status in ('invited', 'joined')) >= 30
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_pool.organiser_id)
             or (b.blocker_id = v_pool.organiser_id
                 and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.mess_order_pool_members (
    pool_id, user_id, status, invited_by)
  values (v_pool.id, v_me, 'joined', v_pool.organiser_id)
  on conflict (pool_id, user_id) do update
    set status = 'joined', updated_at = now();
  perform public.bump_lifetime_stat(
    'mess_order_pool_joins');
  perform public.bump_daily_stat(
    'mess_order_pool_joins');
  return jsonb_build_object('ok', true, 'id', v_pool.id);
end;
$$;
revoke all on function public.join_mess_order_pool(text)
  from public, anon;
grant execute on function public.join_mess_order_pool(text)
  to authenticated;

-- Invitee accepts or declines; a joined non-organiser
-- member leaves while the pool is open (their items go
-- with them). Decline and leave work while off.
create or replace function
  public.respond_mess_order_pool(
    p_pool_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pool public.mess_order_pools%rowtype;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_pool from public.mess_order_pools
    where id = p_pool_id for update;
  select status into v_status
    from public.mess_order_pool_members
    where pool_id = p_pool_id and user_id = v_me
    for update;
  if v_pool.id is null or v_status is null
     or coalesce(p_action, '') not in
          ('accept', 'decline', 'leave') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' then
    if v_status <> 'invited' or v_pool.status <> 'open'
       or not public.mess_order_pool_enabled()
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = v_pool.organiser_id)
               or (b.blocker_id = v_pool.organiser_id
                   and b.blocked_id = v_me)) then
      return jsonb_build_object('ok', false);
    end if;
    update public.mess_order_pool_members
      set status = 'joined', updated_at = now()
      where pool_id = p_pool_id and user_id = v_me;
    perform public.bump_lifetime_stat(
      'mess_order_pool_joins');
    perform public.bump_daily_stat(
      'mess_order_pool_joins');
  elsif p_action = 'decline' then
    if v_status <> 'invited' then
      return jsonb_build_object('ok', false);
    end if;
    update public.mess_order_pool_members
      set status = 'declined', updated_at = now()
      where pool_id = p_pool_id and user_id = v_me;
  else
    if v_status <> 'joined'
       or v_pool.organiser_id = v_me
       or v_pool.status <> 'open' then
      return jsonb_build_object('ok', false);
    end if;
    delete from public.mess_order_pool_items
      where pool_id = p_pool_id and user_id = v_me;
    update public.mess_order_pool_members
      set status = 'left', updated_at = now()
      where pool_id = p_pool_id and user_id = v_me;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_mess_order_pool(uuid, text)
  from public, anon;
grant execute on function
  public.respond_mess_order_pool(uuid, text)
  to authenticated;

-- Organiser management: lock (open -> locked), mark
-- ordered (locked -> ordered), mark delivered
-- (ordered -> delivered), cancel before ordered, or
-- remove a member while open (their items go too).
-- Lock/ordered/delivered need the feature on; remove
-- and cancel work while off.
create or replace function
  public.manage_mess_order_pool(
    p_pool_id uuid, p_action text,
    p_username text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pool public.mess_order_pools%rowtype;
  v_user uuid;
  v_next text;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_pool from public.mess_order_pools
    where id = p_pool_id for update;
  if v_pool.id is null or v_pool.organiser_id <> v_me
     or coalesce(p_action, '') not in
          ('lock', 'ordered', 'delivered', 'cancel',
           'remove') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'remove' then
    if v_pool.status <> 'open' then
      return jsonb_build_object('ok', false);
    end if;
    select p.id into v_user from public.user_profiles p
      where lower(p.username) =
              lower(btrim(coalesce(p_username, '')));
    if v_user is null or v_user = v_me then
      return jsonb_build_object('ok', false);
    end if;
    delete from public.mess_order_pool_items
      where pool_id = p_pool_id and user_id = v_user;
    update public.mess_order_pool_members
      set status = 'removed', updated_at = now()
      where pool_id = p_pool_id and user_id = v_user
        and status in ('invited', 'joined');
    if not found then
      return jsonb_build_object('ok', false);
    end if;
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'cancel' then
    if v_pool.status not in ('open', 'locked') then
      return jsonb_build_object('ok', false);
    end if;
    update public.mess_order_pools
      set status = 'cancelled', updated_at = now()
      where id = p_pool_id;
    return jsonb_build_object('ok', true);
  end if;
  if not public.mess_order_pool_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'lock' and v_pool.status = 'open' then
    v_next := 'locked';
    v_stat := 'mess_order_pools_locked';
  elsif p_action = 'ordered'
        and v_pool.status = 'locked' then
    v_next := 'ordered';
    v_stat := 'mess_order_pools_ordered';
  elsif p_action = 'delivered'
        and v_pool.status = 'ordered' then
    v_next := 'delivered';
    v_stat := 'mess_order_pools_delivered';
  else
    return jsonb_build_object('ok', false);
  end if;
  update public.mess_order_pools
    set status = v_next, updated_at = now()
    where id = p_pool_id;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.manage_mess_order_pool(uuid, text, text)
  from public, anon;
grant execute on function
  public.manage_mess_order_pool(uuid, text, text)
  to authenticated;

-- Add or edit my own item while the pool is open.
-- Price is integer paise; quantity and price bounds
-- mirror MESS_MENU.orderPool.
create or replace function
  public.save_mess_order_pool_item(
    p_pool_id uuid, p_item_id uuid, p_name text,
    p_qty integer, p_price_paise bigint)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_order_pool_enabled()
     or char_length(btrim(coalesce(p_name, '')))
          not between 1 and 80
     or coalesce(p_qty, 0) not between 1 and 99
     or coalesce(p_price_paise, 0)
          not between 1 and 10000000
     or not exists (select 1
          from public.mess_order_pools p
          join public.mess_order_pool_members m
            on m.pool_id = p.id and m.user_id = v_me
            and m.status = 'joined'
          where p.id = p_pool_id and p.status = 'open')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_item_id is null then
    if (select count(*) from public.mess_order_pool_items i
        where i.pool_id = p_pool_id
          and i.user_id = v_me) >= 50 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.mess_order_pool_items (
      pool_id, user_id, name, qty, price_paise)
    values (p_pool_id, v_me, btrim(p_name), p_qty,
      p_price_paise)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'mess_order_pool_items');
    perform public.bump_daily_stat(
      'mess_order_pool_items');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.mess_order_pool_items
    set name = btrim(p_name), qty = p_qty,
        price_paise = p_price_paise, updated_at = now()
    where id = p_item_id and pool_id = p_pool_id
      and user_id = v_me;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true, 'id', p_item_id);
end;
$$;
revoke all on function public.save_mess_order_pool_item(
  uuid, uuid, text, integer, bigint) from public, anon;
grant execute on function public.save_mess_order_pool_item(
  uuid, uuid, text, integer, bigint) to authenticated;

-- Delete my own item while the pool is open. Works
-- while the feature is off so people can tidy up.
create or replace function
  public.delete_mess_order_pool_item(
    p_pool_id uuid, p_item_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not exists (select 1 from public.mess_order_pools p
                 where p.id = p_pool_id
                   and p.status = 'open') then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.mess_order_pool_items
    where id = p_item_id and pool_id = p_pool_id
      and user_id = v_me;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_mess_order_pool_item(uuid, uuid)
  from public, anon;
grant execute on function
  public.delete_mess_order_pool_item(uuid, uuid)
  to authenticated;

-- Convert a delivered pool into ONE shared Split
-- expense. Organiser only, once only (row lock +
-- converted check), payer selectable among joined
-- members. Uneven shares are each member's own item
-- total converted from integer paise, so the existing
-- Split balance logic settles exactly. Blocked while
-- Split or shared Split is off.
create or replace function
  public.convert_mess_order_pool(
    p_pool_id uuid, p_payer_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pool public.mess_order_pools%rowtype;
  v_payer uuid;
  v_total bigint;
  v_owed bigint;
  v_expense uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_pool from public.mess_order_pools
    where id = p_pool_id for update;
  select p.id into v_payer from public.user_profiles p
    join public.mess_order_pool_members m
      on m.user_id = p.id and m.pool_id = p_pool_id
      and m.status = 'joined'
    where lower(p.username) =
            lower(btrim(coalesce(p_payer_username, '')));
  select coalesce(sum(i.qty * i.price_paise), 0),
         coalesce(sum(i.qty * i.price_paise)
           filter (where i.user_id <> v_payer), 0)
    into v_total, v_owed
    from public.mess_order_pool_items i
    where i.pool_id = p_pool_id;
  if v_pool.id is null or v_pool.organiser_id <> v_me
     or v_pool.status <> 'delivered'
     or v_pool.converted_expense_id is not null
     or not public.mess_order_pool_enabled()
     or v_payer is null
     or v_total <= 0 or v_owed <= 0
     or exists (select 1 from public.site_settings s
          where s.key in ('split_enabled',
                          'split_shared_enabled')
            and s.value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.split_shared_expenses (
    created_by, title, amount, category, expense_date,
    paid_by, people, participant_ids, shares)
  select v_me,
    left(v_pool.title || ' · ' || v_pool.place, 80),
    round(v_total::numeric / 100, 2), 'Food',
    (now() at time zone 'Asia/Kolkata')::date,
    v_payer,
    coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.user_id,
        'name', coalesce(nullif(btrim(pr.display_name), ''),
          pr.username, 'Someone'),
        'username', pr.username,
        'avatar_url', coalesce(pr.avatar_url, ''))
      order by t.user_id)
      from (
        select m.user_id
        from public.mess_order_pool_members m
        where m.pool_id = p_pool_id
          and m.status = 'joined'
          and (m.user_id = v_payer or exists (
            select 1 from public.mess_order_pool_items i
            where i.pool_id = p_pool_id
              and i.user_id = m.user_id))
      ) t
      join public.user_profiles pr on pr.id = t.user_id),
      '[]'::jsonb),
    coalesce((select array_agg(t.user_id order by t.user_id)
      from (
        select m.user_id
        from public.mess_order_pool_members m
        where m.pool_id = p_pool_id
          and m.status = 'joined'
          and (m.user_id = v_payer or exists (
            select 1 from public.mess_order_pool_items i
            where i.pool_id = p_pool_id
              and i.user_id = m.user_id))
      ) t), '{}'::uuid[]),
    coalesce((select jsonb_object_agg(
        t.user_id::text,
        round(t.total_paise::numeric / 100, 2))
      from (
        select m.user_id,
          coalesce(sum(i.qty * i.price_paise), 0)
            as total_paise
        from public.mess_order_pool_members m
        left join public.mess_order_pool_items i
          on i.pool_id = p_pool_id
          and i.user_id = m.user_id
        where m.pool_id = p_pool_id
          and m.status = 'joined'
          and (m.user_id = v_payer or exists (
            select 1 from public.mess_order_pool_items x
            where x.pool_id = p_pool_id
              and x.user_id = m.user_id))
        group by m.user_id
      ) t), '{}'::jsonb)
  returning id into v_expense;
  update public.mess_order_pools
    set status = 'converted',
        converted_expense_id = v_expense,
        converted_payer_id = v_payer,
        converted_at = now(), updated_at = now()
    where id = p_pool_id;
  perform public.bump_lifetime_stat(
    'mess_order_pools_converted');
  perform public.bump_daily_stat(
    'mess_order_pools_converted');
  return jsonb_build_object('ok', true,
    'expenseId', v_expense, 'totalPaise', v_total);
end;
$$;
revoke all on function
  public.convert_mess_order_pool(uuid, text)
  from public, anon;
grant execute on function
  public.convert_mess_order_pool(uuid, text)
  to authenticated;

create or replace function
  public.admin_mess_order_pool_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'orderPoolsOpenNow', (select count(*)
      from public.mess_order_pools where status = 'open'),
    'orderPoolsLockedNow', (select count(*)
      from public.mess_order_pools
      where status = 'locked'),
    'orderPoolsOrderedNow', (select count(*)
      from public.mess_order_pools
      where status = 'ordered'),
    'orderPoolsDeliveredNow', (select count(*)
      from public.mess_order_pools
      where status in ('delivered', 'converted')),
    'orderPoolMembersNow', (select count(*)
      from public.mess_order_pool_members
      where status = 'joined'),
    'orderPoolInvitesNow', (select count(*)
      from public.mess_order_pool_members
      where status = 'invited'),
    'orderPoolsCreated', public.lifetime_stat(
      'mess_order_pools_created'),
    'orderPoolsCreatedToday', public.daily_stat(
      'mess_order_pools_created'),
    'orderPoolInvites', public.lifetime_stat(
      'mess_order_pool_invites'),
    'orderPoolJoins', public.lifetime_stat(
      'mess_order_pool_joins'),
    'orderPoolItems', public.lifetime_stat(
      'mess_order_pool_items'),
    'orderPoolLocked', public.lifetime_stat(
      'mess_order_pools_locked'),
    'orderPoolOrdered', public.lifetime_stat(
      'mess_order_pools_ordered'),
    'orderPoolDelivered', public.lifetime_stat(
      'mess_order_pools_delivered'),
    'orderPoolConverted', public.lifetime_stat(
      'mess_order_pools_converted'),
    'orderPoolViews', public.lifetime_stat(
      'mess_order_pool_views'),
    'orderPoolViewsToday', public.daily_stat(
      'mess_order_pool_views'));
end;
$$;
revoke all on function public.admin_mess_order_pool_stats()
  from public, anon;
grant execute on function public.admin_mess_order_pool_stats()
  to authenticated;

-- Contest team panel read gains platformFilterEnabled
-- (v587 SMALL); otherwise identical to v586.
create or replace function
  public.my_coding_contest_teams(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.coding_contest_teams_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'coding_contest_team_views');
    perform public.bump_daily_stat(
      'coding_contest_team_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'platformFilterEnabled',
      public.coding_contest_team_platform_filter_enabled(),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id, 'platform', t.platform,
          'contest', t.contest, 'link', t.link,
          'startsAt', t.starts_at, 'status', t.status,
          'ownerUsername', coalesce(op.username, ''),
          'mine', t.owner_id = v_me,
          'myStatus', mine.status,
          'myRole', mine.role,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', coalesce(mp.username, ''),
                'role', m.role, 'status', m.status,
                'isOwner', m.user_id = t.owner_id)
              order by (m.user_id = t.owner_id) desc,
                m.created_at, m.user_id)
            from public.coding_contest_team_members m
            join public.user_profiles mp on mp.id = m.user_id
            where m.team_id = t.id
              and m.status in ('invited', 'accepted')),
            '[]'::jsonb),
          'notes', case when mine.status <> 'accepted'
            then '[]'::jsonb
            else coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', coalesce(np.username, ''),
                  'body', n.body, 'createdAt', n.created_at)
                order by n.created_at, n.id)
              from public.coding_contest_team_notes n
              join public.user_profiles np
                on np.id = n.author_id
              where n.team_id = t.id), '[]'::jsonb) end,
          'createdAt', t.created_at)
        order by t.starts_at, t.created_at desc, t.id)
      from public.coding_contest_teams t
      join public.coding_contest_team_members mine
        on mine.team_id = t.id and mine.user_id = v_me
        and mine.status in ('invited', 'accepted')
      join public.user_profiles op on op.id = t.owner_id
      where not (mine.status = 'invited' and exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_me
               and b.blocked_id = t.owner_id)
           or (b.blocker_id = t.owner_id
               and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_contest_teams(boolean)
  from public, anon;
grant execute on function
  public.my_coding_contest_teams(boolean)
  to authenticated;

-- Count one platform filter use; never the platform.
create or replace function
  public.record_coding_contest_team_platform_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .coding_contest_team_platform_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_contest_team_platform_filter_uses');
  perform public.bump_daily_stat(
    'coding_contest_team_platform_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_contest_team_platform_filter()
  from public, anon;
grant execute on function
  public.record_coding_contest_team_platform_filter()
  to authenticated;

create or replace function
  public.admin_coding_contest_team_platform_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestTeamPlatformFilterUses', public.lifetime_stat(
      'coding_contest_team_platform_filter_uses'),
    'contestTeamPlatformFilterUsesToday', public.daily_stat(
      'coding_contest_team_platform_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_contest_team_platform_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_contest_team_platform_filter_stats()
  to authenticated;
