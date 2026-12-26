-- Laundry group wash plan (v549 BIG) + Mess copy meal plan
-- (v549 SMALL). Friends wash together: create a wash group
-- for a date and time, join by code, each member sets load
-- type and slip token for one queue/token line against the
-- live board (client-side), members add notes. Member-only
-- reads (RLS), RPC-only writes, no alerts; Admin sees
-- counts only, no public counts. Copying a meal plan is
-- clipboard-only on the device; the server records counts
-- from the real plan after a membership check, never the
-- text. Lifetime counters only ever grow. Labels/limits
-- mirror LAUNDRY.groupWash and MESS_MENU.groupMealPlan.copy
-- in config.js.

insert into public.site_settings (key, value) values
  ('laundry_group_wash_enabled', 'true'),
  ('mess_group_meal_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('laundry_group_wash_views', 0),
  ('laundry_group_washes_created', 0),
  ('laundry_group_wash_joins', 0),
  ('laundry_group_wash_mine_sets', 0),
  ('laundry_group_wash_notes', 0),
  ('mess_group_meal_copies', 0),
  ('mess_group_meal_copy_members', 0),
  ('mess_group_meal_copy_coming', 0),
  ('mess_group_meal_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.laundry_group_wash_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  plan_date date not null,
  plan_time time not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.laundry_group_wash_members (
  plan_id uuid not null
    references public.laundry_group_wash_plans (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  load_type text check (load_type in
    ('Regular', 'Whites', 'Delicates',
     'Heavy / bedding', 'Small load')),
  token integer check (token between 0 and 999999),
  joined_at timestamptz not null default now(),
  primary key (plan_id, user_id)
);
create index if not exists laundry_group_wash_members_user_idx
  on public.laundry_group_wash_members (user_id, plan_id);
create table if not exists public.laundry_group_wash_notes (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null
    references public.laundry_group_wash_plans (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists laundry_group_wash_notes_plan_idx
  on public.laundry_group_wash_notes (plan_id, created_at);

create or replace function public.laundry_group_wash_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'laundry_group_wash_enabled'
      and value = 'false');
$$;
revoke all on function public.laundry_group_wash_enabled()
  from public, anon, authenticated;

create or replace function public.is_laundry_group_wash_member(
  p_plan uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.laundry_group_wash_members
    where plan_id = p_plan and user_id = p_user);
$$;
revoke all on function
  public.is_laundry_group_wash_member(uuid, uuid)
  from public, anon, authenticated;

alter table public.laundry_group_wash_plans
  enable row level security;
alter table public.laundry_group_wash_members
  enable row level security;
alter table public.laundry_group_wash_notes
  enable row level security;
revoke all on public.laundry_group_wash_plans
  from public, anon, authenticated;
revoke all on public.laundry_group_wash_members
  from public, anon, authenticated;
revoke all on public.laundry_group_wash_notes
  from public, anon, authenticated;
grant select on public.laundry_group_wash_plans
  to authenticated;
grant select on public.laundry_group_wash_members
  to authenticated;
grant select on public.laundry_group_wash_notes
  to authenticated;
drop policy if exists "Wash group members only"
  on public.laundry_group_wash_plans;
create policy "Wash group members only"
  on public.laundry_group_wash_plans
  for select to authenticated
  using (public.is_laundry_group_wash_member(
    id, (select auth.uid())));
drop policy if exists "Wash group members only"
  on public.laundry_group_wash_members;
create policy "Wash group members only"
  on public.laundry_group_wash_members
  for select to authenticated
  using (public.is_laundry_group_wash_member(
    plan_id, (select auth.uid())));
drop policy if exists "Wash group members only"
  on public.laundry_group_wash_notes;
create policy "Wash group members only"
  on public.laundry_group_wash_notes
  for select to authenticated
  using (public.is_laundry_group_wash_member(
    plan_id, (select auth.uid())));

-- Every wash group the caller is a member of (upcoming and
-- past), with members' load types/tokens and notes.
create or replace function public.my_laundry_group_wash_plans(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_enabled() then
    return jsonb_build_object('enabled', false,
      'plans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'laundry_group_wash_views');
    perform public.bump_daily_stat('laundry_group_wash_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'date', t.plan_date,
        'time', to_char(t.plan_time, 'HH24:MI'),
        'isCreator', t.created_by = v_me,
        'myLoadType', (select m.load_type
          from public.laundry_group_wash_members m
          where m.plan_id = t.id and m.user_id = v_me),
        'myToken', (select m.token
          from public.laundry_group_wash_members m
          where m.plan_id = t.id and m.user_id = v_me),
        'status', case
          when t.cancelled_at is not null then 'cancelled'
          when ((t.plan_date + t.plan_time)
                at time zone 'Asia/Kolkata') < now()
            then 'past'
          else 'upcoming' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'loadType', m.load_type, 'token', m.token)
            order by m.joined_at)
          from public.laundry_group_wash_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.plan_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at)
            order by n.created_at)
          from public.laundry_group_wash_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.plan_id = t.id), '[]'::jsonb))
        order by t.plan_date, t.plan_time)
      from public.laundry_group_wash_plans t
      where public.is_laundry_group_wash_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_group_wash_plans(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_group_wash_plans(boolean)
  to authenticated;

create or replace function
  public.create_laundry_group_wash_plan(
  p_date date, p_time time)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_date is null or p_time is null
     or p_date < v_today or p_date > v_today + 366 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.laundry_group_wash_plans
        (code, created_by, plan_date, plan_time)
      values (v_code, v_me, p_date, p_time)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.laundry_group_wash_members
    (plan_id, user_id)
  values (v_id, v_me);
  perform public.bump_lifetime_stat(
    'laundry_group_washes_created');
  perform public.bump_daily_stat(
    'laundry_group_washes_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function
  public.create_laundry_group_wash_plan(date, time)
  from public, anon;
grant execute on function
  public.create_laundry_group_wash_plan(date, time)
  to authenticated;

create or replace function public.join_laundry_group_wash_plan(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plan public.laundry_group_wash_plans%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_plan from public.laundry_group_wash_plans t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.cancelled_at is null
     and ((t.plan_date + t.plan_time)
          at time zone 'Asia/Kolkata') >= now();
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_laundry_group_wash_member(v_plan.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.laundry_group_wash_members m
   where m.plan_id = v_plan.id;
  if v_members >= 20 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.laundry_group_wash_members
    (plan_id, user_id)
  values (v_plan.id, v_me)
  on conflict (plan_id, user_id) do nothing;
  perform public.bump_lifetime_stat('laundry_group_wash_joins');
  perform public.bump_daily_stat('laundry_group_wash_joins');
  return jsonb_build_object('ok', true, 'id', v_plan.id);
end;
$$;
revoke all on function
  public.join_laundry_group_wash_plan(text)
  from public, anon;
grant execute on function
  public.join_laundry_group_wash_plan(text)
  to authenticated;

-- Set your own load type and slip token. Members only,
-- upcoming non-cancelled groups only.
create or replace function public.set_laundry_group_wash_mine(
  p_plan uuid, p_load_type text, p_token integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_load_type not in ('Regular', 'Whites', 'Delicates',
       'Heavy / bedding', 'Small load')
     or (p_token is not null
         and p_token not between 0 and 999999) then
    return jsonb_build_object('ok', false);
  end if;
  update public.laundry_group_wash_members m
     set load_type = p_load_type, token = p_token
   where m.plan_id = p_plan and m.user_id = v_me
     and exists (select 1
       from public.laundry_group_wash_plans t
       where t.id = p_plan and t.cancelled_at is null
         and ((t.plan_date + t.plan_time)
              at time zone 'Asia/Kolkata') >= now());
  get diagnostics v_updated = row_count;
  if v_updated < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'laundry_group_wash_mine_sets');
  perform public.bump_daily_stat(
    'laundry_group_wash_mine_sets');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.set_laundry_group_wash_mine(uuid, text, integer)
  from public, anon;
grant execute on function
  public.set_laundry_group_wash_mine(uuid, text, integer)
  to authenticated;

-- Leaving always works; the creator cancels instead so the
-- group stays on everyone's list as cancelled/past.
create or replace function public.leave_laundry_group_wash_plan(
  p_plan uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.laundry_group_wash_plans t where t.id = p_plan;
  if v_creator is null
     or not public.is_laundry_group_wash_member(p_plan, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.laundry_group_wash_plans t
       set cancelled_at = coalesce(t.cancelled_at, now())
     where t.id = p_plan;
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;
  delete from public.laundry_group_wash_members m
   where m.plan_id = p_plan and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.leave_laundry_group_wash_plan(uuid)
  from public, anon;
grant execute on function
  public.leave_laundry_group_wash_plan(uuid)
  to authenticated;

create or replace function public.add_laundry_group_wash_note(
  p_plan uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_laundry_group_wash_member(p_plan, v_me)
     or exists (select 1
        from public.laundry_group_wash_plans t
        where t.id = p_plan and t.cancelled_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.laundry_group_wash_notes
    (plan_id, user_id, body)
  values (p_plan, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('laundry_group_wash_notes');
  perform public.bump_daily_stat('laundry_group_wash_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_laundry_group_wash_note(uuid, text)
  from public, anon;
grant execute on function
  public.add_laundry_group_wash_note(uuid, text)
  to authenticated;

-- Deleting your own note always works.
create or replace function
  public.delete_laundry_group_wash_note(p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.laundry_group_wash_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_laundry_group_wash_note(uuid)
  from public, anon;
grant execute on function
  public.delete_laundry_group_wash_note(uuid)
  to authenticated;

create or replace function
  public.admin_laundry_group_wash_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupWashViews',
      public.lifetime_stat('laundry_group_wash_views'),
    'groupWashViewsToday',
      public.daily_stat('laundry_group_wash_views'),
    'groupWashesCreated',
      public.lifetime_stat('laundry_group_washes_created'),
    'groupWashesCreatedToday',
      public.daily_stat('laundry_group_washes_created'),
    'groupWashesUpcomingNow', (select count(*)
      from public.laundry_group_wash_plans t
      where t.cancelled_at is null
        and ((t.plan_date + t.plan_time)
             at time zone 'Asia/Kolkata') >= now()),
    'groupWashMembersNow', (select count(*)
      from public.laundry_group_wash_members),
    'groupWashJoins',
      public.lifetime_stat('laundry_group_wash_joins'),
    'groupWashJoinsToday',
      public.daily_stat('laundry_group_wash_joins'),
    'groupWashMineSets',
      public.lifetime_stat('laundry_group_wash_mine_sets'),
    'groupWashNotesNow', (select count(*)
      from public.laundry_group_wash_notes),
    'groupWashNotesAdded',
      public.lifetime_stat('laundry_group_wash_notes'));
end;
$$;
revoke all on function public.admin_laundry_group_wash_stats()
  from public, anon;
grant execute on function public.admin_laundry_group_wash_stats()
  to authenticated;

-- Copy meal plan: member-checked, count-only, members/
-- coming/notes counted from the real plan. Needs the
-- group meal plan on.
create or replace function public.mess_group_meal_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_group_meal_plan_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'mess_group_meal_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.mess_group_meal_copy_enabled()
  from public, anon, authenticated;

-- Same meal-group read as v548, plus whether copying is on
-- so the button stays honest if Admin toggles mid-session.
create or replace function public.my_mess_group_meal_plans(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_group_meal_plan_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'plans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('mess_group_meal_views');
    perform public.bump_daily_stat('mess_group_meal_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.mess_group_meal_copy_enabled(),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'date', t.plan_date,
        'meal', t.meal,
        'isCreator', t.created_by = v_me,
        'myComing', (select m.coming
          from public.mess_group_meal_members m
          where m.plan_id = t.id and m.user_id = v_me),
        'status', case
          when t.cancelled_at is not null then 'cancelled'
          when t.plan_date < v_today then 'past'
          else 'upcoming' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'coming', m.coming)
            order by m.joined_at)
          from public.mess_group_meal_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.plan_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at)
            order by n.created_at)
          from public.mess_group_meal_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.plan_id = t.id), '[]'::jsonb))
        order by t.plan_date, t.meal)
      from public.mess_group_meal_plans t
      where public.is_mess_group_meal_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_mess_group_meal_plans(boolean)
  from public, anon;
grant execute on function public.my_mess_group_meal_plans(boolean)
  to authenticated;

create or replace function public.record_mess_group_meal_copy(
  p_plan uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_coming integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_group_meal_copy_enabled()
     or not public.is_mess_group_meal_member(p_plan, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*), count(*) filter (where m.coming)
    into v_members, v_coming
    from public.mess_group_meal_members m
   where m.plan_id = p_plan;
  select count(*) into v_notes
    from public.mess_group_meal_notes n
   where n.plan_id = p_plan;
  perform public.bump_lifetime_stat('mess_group_meal_copies');
  perform public.bump_daily_stat('mess_group_meal_copies');
  perform public.bump_lifetime_stat(
    'mess_group_meal_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'mess_group_meal_copy_coming', v_coming);
  perform public.bump_lifetime_stat(
    'mess_group_meal_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'coming', v_coming,
    'notes', v_notes);
end;
$$;
revoke all on function public.record_mess_group_meal_copy(uuid)
  from public, anon;
grant execute on function public.record_mess_group_meal_copy(uuid)
  to authenticated;

create or replace function public.admin_mess_group_meal_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupMealCopies',
      public.lifetime_stat('mess_group_meal_copies'),
    'groupMealCopiesToday',
      public.daily_stat('mess_group_meal_copies'),
    'groupMealCopyMembers',
      public.lifetime_stat('mess_group_meal_copy_members'),
    'groupMealCopyComing',
      public.lifetime_stat('mess_group_meal_copy_coming'),
    'groupMealCopyNotes',
      public.lifetime_stat('mess_group_meal_copy_notes'));
end;
$$;
revoke all on function public.admin_mess_group_meal_copy_stats()
  from public, anon;
grant execute on function public.admin_mess_group_meal_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
