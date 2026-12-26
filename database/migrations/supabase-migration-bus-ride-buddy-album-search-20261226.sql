-- Bus ride buddy matching (v582 BIG) + Messages shared
-- album search (v582 SMALL). Signed-in people post their own
-- ride plan on the Bus page (from/to stops from the central
-- bus schedule, a date, an earliest/latest time window and
-- a plain note), browse and search other active plans, and
-- see matches ranked by same route and direction, same
-- date and overlapping window, with the reason in plain
-- text. Message opens the existing private conversation.
-- Own plans only can be edited, cancelled, made active
-- again or deleted; expired plans (date passed, or today's
-- window ended, campus time) are hidden automatically.
-- Blocked pairs never see each other's plans. No live
-- location is stored or shown here. Album search filters
-- the shared album panel by album name, caption or adder
-- @username on the device; only a count of uses is
-- recorded, never the search text. Admin counts only.
-- Lifetime counters only grow. Limits mirror
-- BUS.rideBuddy and MESSAGES.sharedAlbum.search in
-- config.js.

insert into public.site_settings (key, value) values
  ('bus_ride_buddy_enabled', 'true'),
  ('private_message_shared_album_search_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_ride_buddy_created', 0),
  ('bus_ride_buddy_views', 0),
  ('bus_ride_buddy_messages', 0),
  ('bus_ride_buddy_cancelled', 0),
  ('message_shared_album_search_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.bus_ride_buddy_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references auth.users (id) on delete cascade,
  from_stop text not null
    check (char_length(btrim(from_stop)) between 1 and 80),
  to_stop text not null
    check (char_length(btrim(to_stop)) between 1 and 80),
  ride_date date not null,
  earliest_time time not null,
  latest_time time not null,
  note text not null default ''
    check (char_length(note) <= 200),
  status text not null default 'active'
    check (status in ('active', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_stop <> to_stop),
  check (earliest_time <= latest_time)
);
create index if not exists bus_ride_buddy_plans_browse_idx
  on public.bus_ride_buddy_plans
    (status, ride_date, earliest_time);
create index if not exists bus_ride_buddy_plans_user_idx
  on public.bus_ride_buddy_plans (user_id, ride_date);

-- True when you and that person have blocked each other
-- either way. Security definer so the read policy above
-- can use it without exposing the blocks table.
create or replace function public.bus_ride_buddy_blocked(
  p_user_id uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_user_id)
       or (b.blocker_id = p_user_id
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function public.bus_ride_buddy_blocked(uuid)
  from public, anon;
grant execute on function public.bus_ride_buddy_blocked(uuid)
  to authenticated;

alter table public.bus_ride_buddy_plans
  enable row level security;
alter table public.bus_ride_buddy_plans replica identity full;
revoke all on public.bus_ride_buddy_plans
  from public, anon, authenticated;
grant select on public.bus_ride_buddy_plans to authenticated;
drop policy if exists "Signed-in read active ride plans"
  on public.bus_ride_buddy_plans;
create policy "Signed-in read active ride plans"
  on public.bus_ride_buddy_plans
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      status = 'active'
      and (ride_date
             > (now() at time zone 'Asia/Kolkata')::date
           or (ride_date
                 = (now() at time zone 'Asia/Kolkata')::date
               and latest_time
                 > (now() at time zone 'Asia/Kolkata')::time))
      and not public.bus_ride_buddy_blocked(user_id)));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'bus_ride_buddy_plans') then
    alter publication supabase_realtime
      add table public.bus_ride_buddy_plans;
  end if;
end $$;

create or replace function public.bus_ride_buddy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_ride_buddy_enabled'
      and value = 'false');
$$;
revoke all on function public.bus_ride_buddy_enabled()
  from public, anon, authenticated;

-- The central bus stops: every from/to in the Admin-edited
-- schedule (site_settings bus_schedule_data), falling back
-- to the built-in schedule's stops when it is missing.
create or replace function public.bus_ride_buddy_stops()
returns text[] language plpgsql stable security definer
set search_path = '' as $$
declare
  v_raw text;
  v_json jsonb;
  v_stops text[];
begin
  select value into v_raw from public.site_settings
    where key = 'bus_schedule_data';
  begin
    v_json := v_raw::jsonb;
  exception when others then
    v_json := null;
  end;
  if v_json is not null then
    select array_agg(distinct stop) into v_stops from (
      select e ->> 'from' as stop
        from jsonb_array_elements(
          (case when jsonb_typeof(v_json -> 'weekday')
                      = 'array'
                then v_json -> 'weekday'
                else '[]'::jsonb end)
          || (case when jsonb_typeof(v_json -> 'weekend')
                          = 'array'
                   then v_json -> 'weekend'
                   else '[]'::jsonb end)) e
      union
      select e ->> 'to' as stop
        from jsonb_array_elements(
          (case when jsonb_typeof(v_json -> 'weekday')
                      = 'array'
                then v_json -> 'weekday'
                else '[]'::jsonb end)
          || (case when jsonb_typeof(v_json -> 'weekend')
                          = 'array'
                   then v_json -> 'weekend'
                   else '[]'::jsonb end)) e
    ) s
    where stop is not null and btrim(stop) <> '';
  end if;
  if v_stops is null or cardinality(v_stops) < 2 then
    return array['LNMIIT', 'Raja Park', 'Ajmeri Gate'];
  end if;
  return v_stops;
end;
$$;
revoke all on function public.bus_ride_buddy_stops()
  from public, anon, authenticated;

-- True once a plan's date has passed, or today's window
-- has ended (campus time). Expired plans are hidden.
create or replace function public.bus_ride_buddy_expired(
  p_date date, p_latest time)
returns boolean language sql stable security definer
set search_path = '' as $$
  select p_date < (now() at time zone 'Asia/Kolkata')::date
    or (p_date = (now() at time zone 'Asia/Kolkata')::date
        and p_latest
          <= (now() at time zone 'Asia/Kolkata')::time);
$$;
revoke all on function
  public.bus_ride_buddy_expired(date, time)
  from public, anon, authenticated;

-- Browse read: other people's active, unexpired plans
-- (blocked pairs excluded either way) plus your own
-- unexpired plans in any state, so you can edit, cancel,
-- make active again or delete them. @username labels only.
create or replace function public.my_bus_ride_buddy(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_ride_buddy_enabled() then
    return jsonb_build_object('enabled', false,
      'plans', '[]'::jsonb, 'mine', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('bus_ride_buddy_views');
    perform public.bump_daily_stat('bus_ride_buddy_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'plans', coalesce((
      select jsonb_agg(plan order by plan ->> 'date',
               plan ->> 'earliest', plan ->> 'username')
      from (
        select jsonb_build_object(
          'id', p.id,
          'userId', p.user_id,
          'username', coalesce((
            select pr.username from public.user_profiles pr
            where pr.id = p.user_id), ''),
          'from', p.from_stop,
          'to', p.to_stop,
          'date', to_char(p.ride_date, 'YYYY-MM-DD'),
          'earliest', to_char(p.earliest_time, 'HH24:MI'),
          'latest', to_char(p.latest_time, 'HH24:MI'),
          'note', p.note,
          'status', p.status) as plan
        from public.bus_ride_buddy_plans p
        where p.user_id <> v_me
          and p.status = 'active'
          and not public.bus_ride_buddy_expired(
            p.ride_date, p.latest_time)
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = p.user_id)
               or (b.blocker_id = p.user_id
                   and b.blocked_id = v_me))
      ) rows), '[]'::jsonb),
    'mine', coalesce((
      select jsonb_agg(plan order by plan ->> 'date',
               plan ->> 'earliest')
      from (
        select jsonb_build_object(
          'id', p.id,
          'userId', p.user_id,
          'username', coalesce((
            select pr.username from public.user_profiles pr
            where pr.id = p.user_id), ''),
          'from', p.from_stop,
          'to', p.to_stop,
          'date', to_char(p.ride_date, 'YYYY-MM-DD'),
          'earliest', to_char(p.earliest_time, 'HH24:MI'),
          'latest', to_char(p.latest_time, 'HH24:MI'),
          'note', p.note,
          'status', p.status) as plan
        from public.bus_ride_buddy_plans p
        where p.user_id = v_me
          and not public.bus_ride_buddy_expired(
            p.ride_date, p.latest_time)
      ) rows), '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_ride_buddy(boolean)
  from public, anon;
grant execute on function public.my_bus_ride_buddy(boolean)
  to authenticated;

-- Post or edit your own plan. Stops must come from the
-- central bus schedule; the date must be today or within
-- the central advance window and the window must not have
-- ended already.
create or replace function public.save_bus_ride_buddy_plan(
  p_id uuid default null,
  p_from text default '',
  p_to text default '',
  p_date date default null,
  p_earliest time default null,
  p_latest time default null,
  p_note text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_from text := btrim(coalesce(p_from, ''));
  v_to text := btrim(coalesce(p_to, ''));
  v_note text := btrim(coalesce(p_note, ''));
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_ride_buddy_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_from = '' or v_to = '' or v_from = v_to
     or not (v_from = any (public.bus_ride_buddy_stops()))
     or not (v_to = any (public.bus_ride_buddy_stops()))
     or p_date is null or p_earliest is null
     or p_latest is null or p_earliest > p_latest
     or p_date < v_today or p_date > v_today + 30
     or public.bus_ride_buddy_expired(p_date, p_latest)
     or char_length(v_note) > 200 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    insert into public.bus_ride_buddy_plans
      (user_id, from_stop, to_stop, ride_date,
       earliest_time, latest_time, note)
    values (v_me, v_from, v_to, p_date,
            p_earliest, p_latest, v_note)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'bus_ride_buddy_created');
    perform public.bump_daily_stat('bus_ride_buddy_created');
  else
    update public.bus_ride_buddy_plans
      set from_stop = v_from, to_stop = v_to,
          ride_date = p_date, earliest_time = p_earliest,
          latest_time = p_latest, note = v_note,
          updated_at = now()
      where id = p_id and user_id = v_me
      returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_bus_ride_buddy_plan(
  uuid, text, text, date, time, time, text)
  from public, anon;
grant execute on function public.save_bus_ride_buddy_plan(
  uuid, text, text, date, time, time, text)
  to authenticated;

-- Cancel, make active again or delete your own plan.
-- Cancelling and deleting always work, even when the
-- feature is turned off; making a plan active again needs
-- it on and the plan unexpired.
create or replace function public.act_bus_ride_buddy_plan(
  p_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plan public.bus_ride_buddy_plans%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_plan from public.bus_ride_buddy_plans
    where id = p_id and user_id = v_me;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'delete' then
    delete from public.bus_ride_buddy_plans where id = p_id;
    return jsonb_build_object('ok', true);
  elsif p_action = 'cancel' then
    if v_plan.status = 'active' then
      update public.bus_ride_buddy_plans
        set status = 'cancelled', updated_at = now()
        where id = p_id;
      perform public.bump_lifetime_stat(
        'bus_ride_buddy_cancelled');
      perform public.bump_daily_stat(
        'bus_ride_buddy_cancelled');
    end if;
    return jsonb_build_object('ok', true);
  elsif p_action = 'activate' then
    if not public.bus_ride_buddy_enabled() then
      return jsonb_build_object('ok', false,
        'enabled', false);
    end if;
    if public.bus_ride_buddy_expired(
         v_plan.ride_date, v_plan.latest_time) then
      return jsonb_build_object('ok', false);
    end if;
    update public.bus_ride_buddy_plans
      set status = 'active', updated_at = now()
      where id = p_id;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function
  public.act_bus_ride_buddy_plan(uuid, text)
  from public, anon;
grant execute on function
  public.act_bus_ride_buddy_plan(uuid, text)
  to authenticated;

-- Count one Message tap on a real, active, unexpired plan
-- that is not your own and not from a blocked pair; the
-- conversation itself is the existing private one.
create or replace function
  public.record_bus_ride_buddy_message(p_plan_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_ride_buddy_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if not exists (
      select 1 from public.bus_ride_buddy_plans p
      where p.id = p_plan_id and p.user_id <> v_me
        and p.status = 'active'
        and not public.bus_ride_buddy_expired(
          p.ride_date, p.latest_time)
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = p.user_id)
             or (b.blocker_id = p.user_id
                 and b.blocked_id = v_me))) then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('bus_ride_buddy_messages');
  perform public.bump_daily_stat('bus_ride_buddy_messages');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_ride_buddy_message(uuid)
  from public, anon;
grant execute on function
  public.record_bus_ride_buddy_message(uuid)
  to authenticated;

create or replace function public.admin_bus_ride_buddy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busRideBuddyPlansNow', (select count(*)
      from public.bus_ride_buddy_plans p
      where p.status = 'active'
        and not public.bus_ride_buddy_expired(
          p.ride_date, p.latest_time)),
    'busRideBuddyPeopleNow', (select count(distinct user_id)
      from public.bus_ride_buddy_plans p
      where p.status = 'active'
        and not public.bus_ride_buddy_expired(
          p.ride_date, p.latest_time)),
    'busRideBuddyCreated',
      public.lifetime_stat('bus_ride_buddy_created'),
    'busRideBuddyCreatedToday',
      public.daily_stat('bus_ride_buddy_created'),
    'busRideBuddyViews',
      public.lifetime_stat('bus_ride_buddy_views'),
    'busRideBuddyViewsToday',
      public.daily_stat('bus_ride_buddy_views'),
    'busRideBuddyMessages',
      public.lifetime_stat('bus_ride_buddy_messages'),
    'busRideBuddyMessagesToday',
      public.daily_stat('bus_ride_buddy_messages'),
    'busRideBuddyCancelled',
      public.lifetime_stat('bus_ride_buddy_cancelled'));
end;
$$;
revoke all on function public.admin_bus_ride_buddy_stats()
  from public, anon;
grant execute on function public.admin_bus_ride_buddy_stats()
  to authenticated;

-- Shared album search (SMALL): needs shared albums on.
create or replace function
  public.message_shared_album_search_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.message_shared_album_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'private_message_shared_album_search_enabled'
        and value = 'false');
$$;
revoke all on function
  public.message_shared_album_search_enabled()
  from public, anon, authenticated;

-- Count one shared album search use; never the text.
create or replace function
  public.record_message_shared_album_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.message_shared_album_search_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'message_shared_album_search_uses');
  perform public.bump_daily_stat(
    'message_shared_album_search_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_message_shared_album_search()
  from public, anon;
grant execute on function
  public.record_message_shared_album_search()
  to authenticated;

create or replace function
  public.admin_message_shared_album_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageSharedAlbumSearchUses',
      public.lifetime_stat(
        'message_shared_album_search_uses'),
    'messageSharedAlbumSearchUsesToday',
      public.daily_stat(
        'message_shared_album_search_uses'));
end;
$$;
revoke all on function
  public.admin_message_shared_album_search_stats()
  from public, anon;
grant execute on function
  public.admin_message_shared_album_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
