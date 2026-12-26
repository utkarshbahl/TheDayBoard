-- Mess group meal plan (v548 BIG) + Bus copy trip (v548
-- SMALL). Friends plan a mess meal together: create a meal
-- group for a date and meal, join by code, members mark
-- coming or not, menu dishes shown client-side with each
-- person's own favourites highlighted, members add notes.
-- Member-only reads (RLS), RPC-only writes; Admin sees
-- counts only, no ratings, no public counts. Copying a bus
-- trip is clipboard-only on the device; the server records
-- counts clamped to the trip's real members/notes after a
-- membership check, never the text. Lifetime counters only
-- ever grow. Labels/limits mirror MESS_MENU.groupMealPlan
-- and BUS_LIVE.group.tripBoard.copy in config.js.

insert into public.site_settings (key, value) values
  ('mess_group_meal_plan_enabled', 'true'),
  ('bus_copy_trip_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('mess_group_meal_views', 0),
  ('mess_group_meals_created', 0),
  ('mess_group_meal_joins', 0),
  ('mess_group_meal_coming_marks', 0),
  ('mess_group_meal_notes', 0),
  ('bus_trip_copies', 0),
  ('bus_trip_copy_members', 0),
  ('bus_trip_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_group_meal_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  plan_date date not null,
  meal text not null check (meal in
    ('Breakfast', 'Lunch', 'Snacks', 'Dinner')),
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.mess_group_meal_members (
  plan_id uuid not null
    references public.mess_group_meal_plans (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  coming boolean,
  joined_at timestamptz not null default now(),
  primary key (plan_id, user_id)
);
create index if not exists mess_group_meal_members_user_idx
  on public.mess_group_meal_members (user_id, plan_id);
create table if not exists public.mess_group_meal_notes (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null
    references public.mess_group_meal_plans (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists mess_group_meal_notes_plan_idx
  on public.mess_group_meal_notes (plan_id, created_at);

create or replace function public.mess_group_meal_plan_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'mess_group_meal_plan_enabled'
      and value = 'false');
$$;
revoke all on function public.mess_group_meal_plan_enabled()
  from public, anon, authenticated;

create or replace function public.is_mess_group_meal_member(
  p_plan uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.mess_group_meal_members
    where plan_id = p_plan and user_id = p_user);
$$;
revoke all on function
  public.is_mess_group_meal_member(uuid, uuid)
  from public, anon, authenticated;

alter table public.mess_group_meal_plans
  enable row level security;
alter table public.mess_group_meal_members
  enable row level security;
alter table public.mess_group_meal_notes
  enable row level security;
revoke all on public.mess_group_meal_plans
  from public, anon, authenticated;
revoke all on public.mess_group_meal_members
  from public, anon, authenticated;
revoke all on public.mess_group_meal_notes
  from public, anon, authenticated;
grant select on public.mess_group_meal_plans to authenticated;
grant select on public.mess_group_meal_members to authenticated;
grant select on public.mess_group_meal_notes to authenticated;
drop policy if exists "Meal group members only"
  on public.mess_group_meal_plans;
create policy "Meal group members only"
  on public.mess_group_meal_plans
  for select to authenticated
  using (public.is_mess_group_meal_member(
    id, (select auth.uid())));
drop policy if exists "Meal group members only"
  on public.mess_group_meal_members;
create policy "Meal group members only"
  on public.mess_group_meal_members
  for select to authenticated
  using (public.is_mess_group_meal_member(
    plan_id, (select auth.uid())));
drop policy if exists "Meal group members only"
  on public.mess_group_meal_notes;
create policy "Meal group members only"
  on public.mess_group_meal_notes
  for select to authenticated
  using (public.is_mess_group_meal_member(
    plan_id, (select auth.uid())));

-- Every meal group the caller is a member of (upcoming and
-- past), with members + coming marks and notes.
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
      'plans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('mess_group_meal_views');
    perform public.bump_daily_stat('mess_group_meal_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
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

create or replace function public.create_mess_group_meal_plan(
  p_date date, p_meal text)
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
  if not public.mess_group_meal_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_meal not in ('Breakfast', 'Lunch', 'Snacks', 'Dinner')
     or p_date is null
     or p_date < v_today or p_date > v_today + 366 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.mess_group_meal_plans
        (code, created_by, plan_date, meal)
      values (v_code, v_me, p_date, p_meal)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.mess_group_meal_members
    (plan_id, user_id, coming)
  values (v_id, v_me, true);
  perform public.bump_lifetime_stat('mess_group_meals_created');
  perform public.bump_daily_stat('mess_group_meals_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_mess_group_meal_plan(
  date, text) from public, anon;
grant execute on function public.create_mess_group_meal_plan(
  date, text) to authenticated;

create or replace function public.join_mess_group_meal_plan(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_plan public.mess_group_meal_plans%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_group_meal_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_plan from public.mess_group_meal_plans t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.cancelled_at is null
     and t.plan_date >= v_today;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_mess_group_meal_member(v_plan.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.mess_group_meal_members m
   where m.plan_id = v_plan.id;
  if v_members >= 20 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.mess_group_meal_members (plan_id, user_id)
  values (v_plan.id, v_me)
  on conflict (plan_id, user_id) do nothing;
  perform public.bump_lifetime_stat('mess_group_meal_joins');
  perform public.bump_daily_stat('mess_group_meal_joins');
  return jsonb_build_object('ok', true, 'id', v_plan.id);
end;
$$;
revoke all on function public.join_mess_group_meal_plan(text)
  from public, anon;
grant execute on function public.join_mess_group_meal_plan(text)
  to authenticated;

-- Mark coming / not coming / clear (null). Members only,
-- upcoming non-cancelled groups only.
create or replace function public.set_mess_group_meal_coming(
  p_plan uuid, p_coming boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_group_meal_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.mess_group_meal_members m
     set coming = p_coming
   where m.plan_id = p_plan and m.user_id = v_me
     and exists (select 1 from public.mess_group_meal_plans t
       where t.id = p_plan and t.cancelled_at is null
         and t.plan_date >= v_today);
  get diagnostics v_updated = row_count;
  if v_updated < 1 then
    return jsonb_build_object('ok', false);
  end if;
  if p_coming is not null then
    perform public.bump_lifetime_stat(
      'mess_group_meal_coming_marks');
    perform public.bump_daily_stat(
      'mess_group_meal_coming_marks');
  end if;
  return jsonb_build_object('ok', true, 'coming', p_coming);
end;
$$;
revoke all on function public.set_mess_group_meal_coming(
  uuid, boolean) from public, anon;
grant execute on function public.set_mess_group_meal_coming(
  uuid, boolean) to authenticated;

-- Leaving always works; the creator cancels instead so the
-- group stays on everyone's list as cancelled/past.
create or replace function public.leave_mess_group_meal_plan(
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
    from public.mess_group_meal_plans t where t.id = p_plan;
  if v_creator is null
     or not public.is_mess_group_meal_member(p_plan, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.mess_group_meal_plans t
       set cancelled_at = coalesce(t.cancelled_at, now())
     where t.id = p_plan;
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;
  delete from public.mess_group_meal_members m
   where m.plan_id = p_plan and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_mess_group_meal_plan(uuid)
  from public, anon;
grant execute on function public.leave_mess_group_meal_plan(uuid)
  to authenticated;

create or replace function public.add_mess_group_meal_note(
  p_plan uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.mess_group_meal_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_mess_group_meal_member(p_plan, v_me)
     or exists (select 1 from public.mess_group_meal_plans t
        where t.id = p_plan and t.cancelled_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.mess_group_meal_notes
    (plan_id, user_id, body)
  values (p_plan, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('mess_group_meal_notes');
  perform public.bump_daily_stat('mess_group_meal_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_mess_group_meal_note(uuid, text) from public, anon;
grant execute on function
  public.add_mess_group_meal_note(uuid, text) to authenticated;

-- Deleting your own note always works.
create or replace function public.delete_mess_group_meal_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.mess_group_meal_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_mess_group_meal_note(uuid)
  from public, anon;
grant execute on function public.delete_mess_group_meal_note(uuid)
  to authenticated;

create or replace function
  public.admin_mess_group_meal_plan_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupMealViews',
      public.lifetime_stat('mess_group_meal_views'),
    'groupMealViewsToday',
      public.daily_stat('mess_group_meal_views'),
    'groupMealsCreated',
      public.lifetime_stat('mess_group_meals_created'),
    'groupMealsCreatedToday',
      public.daily_stat('mess_group_meals_created'),
    'groupMealsUpcomingNow', (select count(*)
      from public.mess_group_meal_plans t
      where t.cancelled_at is null
        and t.plan_date >= v_today),
    'groupMealMembersNow', (select count(*)
      from public.mess_group_meal_members),
    'groupMealJoins',
      public.lifetime_stat('mess_group_meal_joins'),
    'groupMealJoinsToday',
      public.daily_stat('mess_group_meal_joins'),
    'groupMealComingMarks',
      public.lifetime_stat('mess_group_meal_coming_marks'),
    'groupMealNotesNow', (select count(*)
      from public.mess_group_meal_notes),
    'groupMealNotesAdded',
      public.lifetime_stat('mess_group_meal_notes'));
end;
$$;
revoke all on function public.admin_mess_group_meal_plan_stats()
  from public, anon;
grant execute on function public.admin_mess_group_meal_plan_stats()
  to authenticated;

-- Copy trip: member-checked, count-only, members/notes
-- counted from the real trip. Needs the trip board on.
create or replace function public.bus_copy_trip_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_group_trip_board_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'bus_copy_trip_enabled'
        and value = 'false');
$$;
revoke all on function public.bus_copy_trip_enabled()
  from public, anon, authenticated;

-- Same trip read as v547, plus whether copying is on so
-- the button stays honest if Admin toggles it mid-session.
create or replace function public.my_bus_group_trips(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_group_trip_board_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'trips', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'bus_group_trip_board_views');
    perform public.bump_daily_stat('bus_group_trip_board_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.bus_copy_trip_enabled(),
    'trips', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'route', t.route,
        'date', t.trip_date,
        'time', to_char(t.trip_time, 'HH24:MI'),
        'meetingStop', t.meeting_stop,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.cancelled_at is not null then 'cancelled'
          when ((t.trip_date + t.trip_time)
                at time zone 'Asia/Kolkata') < now()
            then 'past'
          else 'upcoming' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.bus_group_trip_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.trip_id = t.id), '[]'::jsonb),
        'liveRiders', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username, 'route', s.route,
            'updatedAt', s.updated_at)
            order by s.updated_at desc)
          from public.bus_group_trip_members m
          join public.bus_live_shares s
            on s.user_id = m.user_id
           and s.expires_at > now()
          left join public.user_profiles p on p.id = m.user_id
          where m.trip_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at)
            order by n.created_at)
          from public.bus_group_trip_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.trip_id = t.id), '[]'::jsonb))
        order by t.trip_date, t.trip_time)
      from public.bus_group_trips t
      where public.is_bus_group_trip_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_group_trips(boolean)
  from public, anon;
grant execute on function public.my_bus_group_trips(boolean)
  to authenticated;

create or replace function public.record_bus_copy_trip(
  p_trip uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_copy_trip_enabled()
     or not public.is_bus_group_trip_member(p_trip, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.bus_group_trip_members m
   where m.trip_id = p_trip;
  select count(*) into v_notes
    from public.bus_group_trip_notes n
   where n.trip_id = p_trip;
  perform public.bump_lifetime_stat('bus_trip_copies');
  perform public.bump_daily_stat('bus_trip_copies');
  perform public.bump_lifetime_stat(
    'bus_trip_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'bus_trip_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'notes', v_notes);
end;
$$;
revoke all on function public.record_bus_copy_trip(uuid)
  from public, anon;
grant execute on function public.record_bus_copy_trip(uuid)
  to authenticated;

create or replace function public.admin_bus_copy_trip_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'tripCopies', public.lifetime_stat('bus_trip_copies'),
    'tripCopiesToday', public.daily_stat('bus_trip_copies'),
    'tripCopyMembers',
      public.lifetime_stat('bus_trip_copy_members'),
    'tripCopyNotes',
      public.lifetime_stat('bus_trip_copy_notes'));
end;
$$;
revoke all on function public.admin_bus_copy_trip_stats()
  from public, anon;
grant execute on function public.admin_bus_copy_trip_stats()
  to authenticated;

notify pgrst, 'reload schema';
