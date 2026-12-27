-- Bus saved ride-buddy searches
-- (v688 BIG) + Laundry saved
-- slot-booking search load filter
-- (v688 SMALL).
-- Saved ride-buddy searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional central direction and an
-- optional central stop); the line
-- naming their own ride plans that
-- match (keyword in the stop,
-- direction or status; a chosen
-- direction or stop restricts), with
-- from/to stops, date, time window
-- and status exactly as ride buddy
-- matching shows them to that person
-- and matched buddies only as
-- @username (blocked pairs excluded),
-- is worked out on open on the server
-- from their own plans only -- no
-- plan id and other people's plans
-- are never in the payload. Nothing
-- about a match is stored and no
-- alerts are sent. Load filter: plain
-- All plus each central load type
-- present in your own saved
-- slot-booking searches (any-load
-- searches only under All), central
-- load type order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which load
-- type. Lifetime counters only grow.
-- Bounds mirror
-- BUS.rideBuddy.savedSearches,
-- BUS.savedStopSearches,
-- LAUNDRY.savedSlotBookingSearches
-- and LAUNDRY.savedSlotBookingSearches
-- .loadFilter. The campus stop below
-- mirrors BUS_SHARE.campusStop (bus
-- data).

insert into public.site_settings (key, value) values
  ('bus_ride_buddy_saved_searches_enabled',
    'true'),
  ('laundry_saved_slot_booking_searches_load_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_ride_buddy_saved_searches_added', 0),
  ('bus_ride_buddy_saved_searches_edited', 0),
  ('bus_ride_buddy_saved_searches_deleted', 0),
  ('bus_ride_buddy_saved_searches_views', 0),
  ('laundry_saved_slot_booking_search_load_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.bus_ride_buddy_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  direction text not null default ''
    check (direction in ('', 'from_campus',
      'to_campus')),
  stop text not null default ''
    check (char_length(btrim(stop)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  bus_ride_buddy_saved_searches_user_idx
  on public.bus_ride_buddy_saved_searches
  (user_id, created_at desc);

alter table public.bus_ride_buddy_saved_searches
  enable row level security;
revoke all on public.bus_ride_buddy_saved_searches
  from public, anon;
revoke all on public.bus_ride_buddy_saved_searches
  from authenticated;
grant select on public.bus_ride_buddy_saved_searches
  to authenticated;
drop policy if exists
  "Own bus ride buddy saved searches only"
  on public.bus_ride_buddy_saved_searches;
create policy
  "Own bus ride buddy saved searches only"
  on public.bus_ride_buddy_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'bus_ride_buddy_saved_searches')
  then
    alter publication supabase_realtime add table
      public.bus_ride_buddy_saved_searches;
  end if;
end $$;

create or replace function
  public.bus_ride_buddy_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'bus_ride_buddy_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.bus_ride_buddy_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.bus_ride_buddy_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_ride_buddy_enabled();
$$;
revoke all on function
  public.bus_ride_buddy_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- unexpired ride plans only whose stop,
-- direction or status contains the
-- keyword (a chosen direction or stop
-- restricts), with matched buddies --
-- other active plans on the same route
-- and date with an overlapping window,
-- exactly as matching shows them --
-- only as @username, blocked pairs
-- excluded either way. No plan id and
-- other people's plans are never in
-- the payload. None while off or while
-- ride buddy matching is off. The
-- central stops ride along for the
-- optional stop choice.
create or replace function
  public.my_bus_ride_buddy_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .bus_ride_buddy_saved_searches_enabled();
  v_parent boolean := public
    .bus_ride_buddy_saved_searches_parent_enabled();
  v_campus text := 'LNMIIT';
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'bus_ride_buddy_saved_searches_views');
    perform public.bump_daily_stat(
      'bus_ride_buddy_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'stops', case when v_enabled and v_parent
      then to_jsonb(public.bus_ride_buddy_stops())
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'direction', s.direction,
          'stop', s.stop,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'from', p.from_stop,
                  'to', p.to_stop,
                  'date', to_char(p.ride_date,
                    'YYYY-MM-DD'),
                  'earliest', to_char(
                    p.earliest_time, 'HH24:MI'),
                  'latest', to_char(
                    p.latest_time, 'HH24:MI'),
                  'status', p.status,
                  'buddies', case
                    when p.status = 'active' then coalesce((
                      select jsonb_agg(
                          pr.username
                          order by pr.username)
                      from public.bus_ride_buddy_plans q
                      join public.user_profiles pr
                        on pr.id = q.user_id
                      where q.user_id <> v_me
                        and q.status = 'active'
                        and q.from_stop = p.from_stop
                        and q.to_stop = p.to_stop
                        and q.ride_date = p.ride_date
                        and q.earliest_time
                          <= p.latest_time
                        and q.latest_time
                          >= p.earliest_time
                        and not public
                          .bus_ride_buddy_expired(
                            q.ride_date,
                            q.latest_time)
                        and pr.username is not null
                        and btrim(pr.username) <> ''
                        and not exists (
                          select 1
                          from public.user_blocks b
                          where (b.blocker_id = v_me
                                 and b.blocked_id
                                   = q.user_id)
                             or (b.blocker_id
                                   = q.user_id
                                 and b.blocked_id
                                   = v_me)))
                      , '[]'::jsonb)
                    else '[]'::jsonb end)
                order by p.ride_date,
                  p.earliest_time, p.created_at, p.id)
              from public.bus_ride_buddy_plans p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.user_id = v_me
                and not public.bus_ride_buddy_expired(
                  p.ride_date, p.latest_time)
                and (s.direction = ''
                  or (s.direction = 'from_campus'
                    and p.from_stop = v_campus)
                  or (s.direction = 'to_campus'
                    and p.to_stop = v_campus))
                and (s.stop = ''
                  or s.stop = p.from_stop
                  or s.stop = p.to_stop)
                and (
                  lower(p.from_stop) like
                    '%' || k.kw || '%'
                  or lower(p.to_stop) like
                    '%' || k.kw || '%'
                  or lower(p.status) like
                    '%' || k.kw || '%'
                  or lower(case p.status
                       when 'active' then 'Active'
                       when 'cancelled'
                         then 'Cancelled'
                       else p.status end) like
                    '%' || k.kw || '%'
                  or lower(case
                       when p.from_stop = v_campus
                         then 'Leaving campus from_campus'
                       when p.to_stop = v_campus
                         then 'Heading to campus to_campus'
                       else '' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.bus_ride_buddy_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_ride_buddy_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_ride_buddy_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Direction must be a central direction
-- (or empty for all directions) and
-- stop a central bus stop (or empty
-- for any stop).
create or replace function
  public.save_bus_ride_buddy_saved_search(
    p_id uuid,
    p_keyword text,
    p_direction text,
    p_stop text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_direction text := btrim(coalesce(p_direction, ''));
  v_stop text := btrim(coalesce(p_stop, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .bus_ride_buddy_saved_searches_enabled()
      or not public
        .bus_ride_buddy_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_direction not in ('', 'from_campus',
        'to_campus')
      or (v_stop <> '' and not (v_stop = any (
        public.bus_ride_buddy_stops()))) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.bus_ride_buddy_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.bus_ride_buddy_saved_searches (
        user_id, keyword, direction, stop)
    values (v_me, v_keyword, v_direction, v_stop)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'bus_ride_buddy_saved_searches_added');
    perform public.bump_daily_stat(
      'bus_ride_buddy_saved_searches_added');
  else
    update public.bus_ride_buddy_saved_searches
    set keyword = v_keyword,
        direction = v_direction,
        stop = v_stop,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'bus_ride_buddy_saved_searches_edited');
    perform public.bump_daily_stat(
      'bus_ride_buddy_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_bus_ride_buddy_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_bus_ride_buddy_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_bus_ride_buddy_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.bus_ride_buddy_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'bus_ride_buddy_saved_searches_deleted');
  perform public.bump_daily_stat(
    'bus_ride_buddy_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_bus_ride_buddy_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_bus_ride_buddy_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_bus_ride_buddy_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busRideBuddySavedSearchesNow',
      (select count(*)
        from public.bus_ride_buddy_saved_searches),
    'busRideBuddySavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.bus_ride_buddy_saved_searches),
    'busRideBuddySavedSearchesAdded',
      public.lifetime_stat(
        'bus_ride_buddy_saved_searches_added'),
    'busRideBuddySavedSearchesAddedToday',
      public.daily_stat(
        'bus_ride_buddy_saved_searches_added'),
    'busRideBuddySavedSearchesEdited',
      public.lifetime_stat(
        'bus_ride_buddy_saved_searches_edited'),
    'busRideBuddySavedSearchesDeleted',
      public.lifetime_stat(
        'bus_ride_buddy_saved_searches_deleted'),
    'busRideBuddySavedSearchViews',
      public.lifetime_stat(
        'bus_ride_buddy_saved_searches_views'),
    'busRideBuddySavedSearchViewsToday',
      public.daily_stat(
        'bus_ride_buddy_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_bus_ride_buddy_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_bus_ride_buddy_saved_search_stats()
  to authenticated;

create or replace function
  public.laundry_saved_slot_booking_search_load_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .laundry_saved_slot_booking_searches_enabled()
    and public
      .laundry_saved_slot_booking_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'laundry_saved_slot_booking_searches_load_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.laundry_saved_slot_booking_search_load_filter_enabled()
  from public, anon, authenticated;

-- Laundry saved slot-booking searches
-- read gains the load filter toggle
-- state (v688 SMALL); otherwise the
-- v687 read is unchanged.
create or replace function
  public.my_laundry_saved_slot_booking_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .laundry_saved_slot_booking_searches_enabled();
  v_parent boolean := public
    .laundry_saved_slot_booking_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'laundry_saved_slot_booking_searches_views');
    perform public.bump_daily_stat(
      'laundry_saved_slot_booking_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'loadFilterEnabled', public
      .laundry_saved_slot_booking_search_load_filter_enabled(),
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'loadType', s.load_type,
          'day', s.day,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'date', to_char(b.slot_date,
                    'YYYY-MM-DD'),
                  'slotLabel', case b.slot_id
                    when '07:00' then '7–9 AM'
                    when '09:00' then '9–11 AM'
                    when '11:00' then '11 AM–1 PM'
                    when '14:00' then '2–4 PM'
                    when '16:00' then '4–6 PM'
                    when '18:00' then '6–8 PM'
                    when '20:00' then '8–10 PM'
                    else b.slot_id end,
                  'loadType', b.load_type,
                  'status', b.status,
                  'position', case when b.status in (
                      'booked', 'waitlisted',
                      'started') then (
                    select count(*)
                    from public.laundry_slot_bookings q
                    where q.slot_date = b.slot_date
                      and q.slot_id = b.slot_id
                      and q.status = case
                        when b.status = 'waitlisted'
                          then 'waitlisted'
                          else q.status end
                      and (b.status = 'waitlisted'
                           or q.status in
                             ('booked', 'started'))
                      and (q.created_at, q.id)
                        <= (b.created_at, b.id))
                    else null end)
                order by b.slot_date, b.slot_id,
                  b.created_at, b.id)
              from public.laundry_slot_bookings b
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where b.user_id = v_me
                and b.slot_date >= v_today - 30
                and (s.load_type = ''
                  or b.load_type = s.load_type)
                and (s.day = '' or s.day = case
                  extract(isodow from b.slot_date)
                    when 1 then 'monday'
                    when 2 then 'tuesday'
                    when 3 then 'wednesday'
                    when 4 then 'thursday'
                    when 5 then 'friday'
                    when 6 then 'saturday'
                    else 'sunday' end)
                and (
                  lower(case
                    extract(isodow from b.slot_date)
                      when 1 then 'Monday'
                      when 2 then 'Tuesday'
                      when 3 then 'Wednesday'
                      when 4 then 'Thursday'
                      when 5 then 'Friday'
                      when 6 then 'Saturday'
                      else 'Sunday' end) like
                    '%' || k.kw || '%'
                  or lower(b.slot_id) like
                    '%' || k.kw || '%'
                  or lower(case b.slot_id
                       when '07:00' then '7–9 AM'
                       when '09:00' then '9–11 AM'
                       when '11:00' then '11 AM–1 PM'
                       when '14:00' then '2–4 PM'
                       when '16:00' then '4–6 PM'
                       when '18:00' then '6–8 PM'
                       when '20:00' then '8–10 PM'
                       else b.slot_id end) like
                    '%' || k.kw || '%'
                  or lower(b.load_type) like
                    '%' || k.kw || '%'
                  or lower(b.status) like
                    '%' || k.kw || '%'
                  or lower(case b.status
                       when 'booked' then 'Booked'
                       when 'waitlisted'
                         then 'Waitlisted'
                       when 'started' then 'Started'
                       when 'done' then 'Done'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'no_show' then 'No-show'
                       else b.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.laundry_saved_slot_booking_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_saved_slot_booking_searches(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_saved_slot_booking_searches(boolean)
  to authenticated;

-- Count a load-filter use; never
-- which load type.
create or replace function
  public.record_laundry_saved_slot_booking_search_load_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .laundry_saved_slot_booking_search_load_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_slot_booking_search_load_filter_uses');
  perform public.bump_daily_stat(
    'laundry_saved_slot_booking_search_load_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_laundry_saved_slot_booking_search_load_filter()
  from public, anon;
grant execute on function
  public.record_laundry_saved_slot_booking_search_load_filter()
  to authenticated;

create or replace function
  public.admin_laundry_saved_slot_booking_search_load_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedSlotBookingSearchLoadFilterUses',
      public.lifetime_stat(
        'laundry_saved_slot_booking_search_load_filter_uses'),
    'laundrySavedSlotBookingSearchLoadFilterUsesToday',
      public.daily_stat(
        'laundry_saved_slot_booking_search_load_filter_uses'));
end;
$$;
revoke all on function
  public.admin_laundry_saved_slot_booking_search_load_filter_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_saved_slot_booking_search_load_filter_stats()
  to authenticated;
