-- Bus pass tracker (v619 BIG) + Clubs member
-- directory role filter (v619 SMALL).
-- Tracker: a signed-in person keeps their own bus
-- passes (name, central pass type, route from the
-- central bus schedule stops -- free text within the
-- central max only if no stops are available -- start
-- and expiry dates, optional trips total and left,
-- note), logs trips to count trips left down with a
-- trip history, and edits or deletes their own.
-- Own-only; no public aggregate counts. Filter:
-- plain All plus the central roles present in the
-- shown member directory, composing with search;
-- only a count of uses is recorded. Lifetime
-- counters only grow. Bounds mirror
-- BUS.passTracker and
-- CLUBS.memberDirectory.roleFilter.

insert into public.site_settings (key, value) values
  ('bus_pass_tracker_enabled', 'true'),
  ('clubs_member_directory_role_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_pass_added', 0),
  ('bus_pass_edited', 0),
  ('bus_pass_deleted', 0),
  ('bus_pass_trips_logged', 0),
  ('bus_pass_views', 0),
  ('clubs_member_role_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.bus_passes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  pass_type text not null
    check (pass_type in ('monthly', 'semester',
      'trip_card', 'student', 'other')),
  from_stop text not null
    check (char_length(btrim(from_stop)) between 1 and 80),
  to_stop text not null
    check (char_length(btrim(to_stop)) between 1 and 80),
  start_date date not null,
  expiry_date date not null,
  trips_total integer
    check (trips_total is null
      or trips_total between 0 and 10000),
  trips_left integer
    check (trips_left is null
      or trips_left between 0 and 10000),
  note text not null default ''
    check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_stop <> to_stop),
  check (expiry_date >= start_date),
  check (trips_total is null or trips_left is null
    or trips_left <= trips_total)
);
create index if not exists bus_passes_user_idx
  on public.bus_passes (user_id, expiry_date);

create table if not exists public.bus_pass_trips (
  id uuid primary key default gen_random_uuid(),
  pass_id uuid not null references public.bus_passes (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  taken_on date not null
    default ((now() at time zone 'Asia/Kolkata')::date),
  created_at timestamptz not null default now()
);
create index if not exists bus_pass_trips_pass_idx
  on public.bus_pass_trips (pass_id, taken_on desc);

alter table public.bus_passes enable row level security;
revoke all on public.bus_passes from public, anon;
revoke all on public.bus_passes from authenticated;
grant select on public.bus_passes to authenticated;
drop policy if exists "Own bus passes only"
  on public.bus_passes;
create policy "Own bus passes only"
  on public.bus_passes
  for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.bus_pass_trips
  enable row level security;
revoke all on public.bus_pass_trips from public, anon;
revoke all on public.bus_pass_trips from authenticated;
grant select on public.bus_pass_trips to authenticated;
drop policy if exists "Own bus pass trips only"
  on public.bus_pass_trips;
create policy "Own bus pass trips only"
  on public.bus_pass_trips
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'bus_passes') then
    alter publication supabase_realtime
      add table public.bus_passes;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'bus_pass_trips') then
    alter publication supabase_realtime
      add table public.bus_pass_trips;
  end if;
end $$;

create or replace function
  public.bus_pass_tracker_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_pass_tracker_enabled'
      and value = 'false');
$$;
revoke all on function public.bus_pass_tracker_enabled()
  from public, anon, authenticated;

create or replace function
  public.clubs_member_directory_role_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_member_directory_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'clubs_member_directory_role_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.clubs_member_directory_role_filter_enabled()
  from public, anon, authenticated;

-- Own passes always (so deleting works while off),
-- with trip history and the central bus stops.
create or replace function public.my_bus_passes(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.bus_pass_tracker_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat('bus_pass_views');
    perform public.bump_daily_stat('bus_pass_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'stops', to_jsonb(public.bus_ride_buddy_stops()),
    'passes', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'passType', p.pass_type,
          'from', p.from_stop,
          'to', p.to_stop,
          'startDate', p.start_date,
          'expiryDate', p.expiry_date,
          'tripsTotal', p.trips_total,
          'tripsLeft', p.trips_left,
          'note', p.note,
          'createdAt', p.created_at,
          'trips', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', t.id,
                'takenOn', t.taken_on)
              order by t.taken_on desc,
                t.created_at desc)
            from public.bus_pass_trips t
            where t.pass_id = p.id and t.user_id = v_me),
            '[]'::jsonb))
        order by p.expiry_date, p.name)
      from public.bus_passes p
      where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_passes(boolean)
  from public, anon;
grant execute on function public.my_bus_passes(boolean)
  to authenticated;

-- Add or edit an own pass. Route stops must be
-- central bus stops when stops are available.
create or replace function public.save_bus_pass(
  p_id uuid, p_name text, p_pass_type text,
  p_from_stop text, p_to_stop text,
  p_start_date date, p_expiry_date date,
  p_trips_total integer, p_trips_left integer,
  p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_stops text[] := public.bus_ride_buddy_stops();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.bus_pass_tracker_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_name is null
     or char_length(btrim(p_name)) not between 1 and 80
     or p_pass_type is null
     or p_pass_type not in ('monthly', 'semester',
       'trip_card', 'student', 'other')
     or p_from_stop is null
     or char_length(btrim(p_from_stop)) not between 1 and 80
     or p_to_stop is null
     or char_length(btrim(p_to_stop)) not between 1 and 80
     or btrim(p_from_stop) = btrim(p_to_stop)
     or (coalesce(array_length(v_stops, 1), 0) >= 2
       and (not (btrim(p_from_stop) = any (v_stops))
         or not (btrim(p_to_stop) = any (v_stops))))
     or p_start_date is null or p_expiry_date is null
     or p_expiry_date < p_start_date
     or p_start_date < v_today - interval '5 years'
     or p_expiry_date > v_today + interval '5 years'
     or (p_trips_total is not null
       and p_trips_total not between 0 and 10000)
     or (p_trips_left is not null
       and p_trips_left not between 0 and 10000)
     or (p_trips_total is not null
       and p_trips_left is not null
       and p_trips_left > p_trips_total)
     or char_length(coalesce(p_note, '')) > 200
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*) from public.bus_passes
        where user_id = v_me) >= 50 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.bus_passes (
      user_id, name, pass_type, from_stop, to_stop,
      start_date, expiry_date, trips_total, trips_left,
      note)
    values (v_me, btrim(p_name), p_pass_type,
      btrim(p_from_stop), btrim(p_to_stop),
      p_start_date, p_expiry_date, p_trips_total,
      coalesce(p_trips_left, p_trips_total),
      coalesce(p_note, ''))
    returning id into v_id;
    perform public.bump_lifetime_stat('bus_pass_added');
    perform public.bump_daily_stat('bus_pass_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.bus_passes
  set name = btrim(p_name), pass_type = p_pass_type,
      from_stop = btrim(p_from_stop),
      to_stop = btrim(p_to_stop),
      start_date = p_start_date,
      expiry_date = p_expiry_date,
      trips_total = p_trips_total,
      trips_left = coalesce(p_trips_left, p_trips_total),
      note = coalesce(p_note, ''),
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own bus passes only';
  end if;
  perform public.bump_lifetime_stat('bus_pass_edited');
  perform public.bump_daily_stat('bus_pass_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_bus_pass(
  uuid, text, text, text, text, date, date,
  integer, integer, text) from public, anon;
grant execute on function public.save_bus_pass(
  uuid, text, text, text, text, date, date,
  integer, integer, text) to authenticated;

-- Log one trip on an own pass: trips left counts
-- down when set; expired or used-up passes refuse.
create or replace function public.log_bus_pass_trip(
  p_pass_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_pass public.bus_passes%rowtype;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.bus_pass_tracker_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_pass from public.bus_passes
  where id = p_pass_id and user_id = v_me
  for update;
  if not found then
    raise exception 'Own bus passes only';
  end if;
  if v_pass.expiry_date < v_today
     or (v_pass.trips_left is not null
       and v_pass.trips_left <= 0) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.bus_pass_trips (pass_id, user_id)
  values (p_pass_id, v_me);
  if v_pass.trips_left is not null then
    update public.bus_passes
    set trips_left = trips_left - 1, updated_at = now()
    where id = p_pass_id and user_id = v_me;
  end if;
  perform public.bump_lifetime_stat(
    'bus_pass_trips_logged');
  perform public.bump_daily_stat('bus_pass_trips_logged');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.log_bus_pass_trip(uuid)
  from public, anon;
grant execute on function public.log_bus_pass_trip(uuid)
  to authenticated;

-- Deleting your own pass still works while off.
create or replace function public.delete_bus_pass(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.bus_passes
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own bus passes only';
  end if;
  perform public.bump_lifetime_stat('bus_pass_deleted');
  perform public.bump_daily_stat('bus_pass_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_bus_pass(uuid)
  from public, anon;
grant execute on function public.delete_bus_pass(uuid)
  to authenticated;

create or replace function public.admin_bus_pass_stats()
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
    'busPassesNow', (select count(*)
      from public.bus_passes),
    'busPassPeopleNow', (select count(distinct user_id)
      from public.bus_passes),
    'busPassesActiveNow', (select count(*)
      from public.bus_passes
      where expiry_date >= v_today
        and (trips_left is null or trips_left > 0)),
    'busPassesExpiredNow', (select count(*)
      from public.bus_passes
      where expiry_date < v_today),
    'busPassesAdded',
      public.lifetime_stat('bus_pass_added'),
    'busPassesAddedToday',
      public.daily_stat('bus_pass_added'),
    'busPassesEdited',
      public.lifetime_stat('bus_pass_edited'),
    'busPassesDeleted',
      public.lifetime_stat('bus_pass_deleted'),
    'busPassTripsLogged',
      public.lifetime_stat('bus_pass_trips_logged'),
    'busPassTripsLoggedToday',
      public.daily_stat('bus_pass_trips_logged'),
    'busPassViews', public.lifetime_stat('bus_pass_views'),
    'busPassViewsToday', public.daily_stat('bus_pass_views'));
end;
$$;
revoke all on function public.admin_bus_pass_stats()
  from public, anon;
grant execute on function public.admin_bus_pass_stats()
  to authenticated;

-- Member directory read gains the role-filter toggle
-- state (v619 SMALL); otherwise the v618 read is
-- unchanged.
create or replace function public.club_member_directory(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.clubs_member_directory_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'clubs_member_directory_views');
    perform public.bump_daily_stat(
      'clubs_member_directory_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'roleFilterEnabled',
      public.clubs_member_directory_role_filter_enabled(),
    'mine', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', m.id,
          'clubSlug', m.club_slug,
          'role', m.role,
          'visible', m.visible,
          'createdAt', m.created_at)
        order by m.club_slug)
      from public.club_member_directory m
      where m.user_id = v_me),
      '[]'::jsonb),
    'members', case when not v_enabled then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'userId', m.user_id,
            'username', p.username,
            'clubSlug', m.club_slug,
            'role', m.role,
            'isMe', m.user_id = v_me)
          order by m.club_slug, p.username)
        from public.club_member_directory m
        join public.user_profiles p on p.id = m.user_id
        where m.visible
          and p.username is not null
          and btrim(p.username) <> ''
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = m.user_id)
               or (b.blocker_id = m.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb) end);
end;
$$;
revoke all on function public.club_member_directory(boolean)
  from public, anon;
grant execute on function public.club_member_directory(boolean)
  to authenticated;

-- Count one role-filter use; never any detail.
create or replace function
  public.record_clubs_member_role_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .clubs_member_directory_role_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_member_role_filter_uses');
  perform public.bump_daily_stat(
    'clubs_member_role_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_member_role_filter()
  from public, anon;
grant execute on function
  public.record_clubs_member_role_filter()
  to authenticated;

create or replace function
  public.admin_clubs_member_role_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsMemberRoleFilterUses', public.lifetime_stat(
      'clubs_member_role_filter_uses'),
    'clubsMemberRoleFilterUsesToday', public.daily_stat(
      'clubs_member_role_filter_uses'));
end;
$$;
revoke all on function
  public.admin_clubs_member_role_filter_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_member_role_filter_stats()
  to authenticated;
