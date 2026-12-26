-- Laundry saved slot-booking searches
-- (v687 BIG) + Mess saved meal-token
-- search meal filter (v687 SMALL).
-- Saved slot-booking searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional central load type and an
-- optional central day); the line
-- naming their own slot bookings that
-- match (keyword in the day, slot,
-- load type or status; a chosen load
-- type or day restricts), with
-- day/date, slot, load type and
-- status/position exactly as slot
-- booking shows them to that person,
-- is worked out on open on the server
-- from their own bookings only -- no
-- booking id and other people's
-- bookings are never in the payload.
-- Nothing about a match is stored and
-- no alerts are sent. Meal filter:
-- plain All plus each central meal
-- present in your own saved meal-token
-- searches (any-meal searches only
-- under All), central meal order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which meal. Lifetime counters
-- only grow. Bounds mirror
-- LAUNDRY.savedSlotBookingSearches,
-- LAUNDRY.slotBooking,
-- LAUNDRY.savedSlotSearches,
-- MESS_MENU.savedMealTokenSearches
-- and MESS_MENU.savedMealTokenSearches
-- .mealFilter.

insert into public.site_settings (key, value) values
  ('laundry_saved_slot_booking_searches_enabled',
    'true'),
  ('mess_saved_meal_token_searches_meal_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('laundry_saved_slot_booking_searches_added', 0),
  ('laundry_saved_slot_booking_searches_edited', 0),
  ('laundry_saved_slot_booking_searches_deleted', 0),
  ('laundry_saved_slot_booking_searches_views', 0),
  ('mess_saved_meal_token_search_meal_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.laundry_saved_slot_booking_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  load_type text not null default ''
    check (load_type in ('', 'Regular', 'Whites',
      'Delicates', 'Heavy / bedding', 'Small load')),
  day text not null default ''
    check (day in ('', 'monday', 'tuesday',
      'wednesday', 'thursday', 'friday',
      'saturday', 'sunday')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  laundry_saved_slot_booking_searches_user_idx
  on public.laundry_saved_slot_booking_searches
  (user_id, created_at desc);

alter table public.laundry_saved_slot_booking_searches
  enable row level security;
revoke all on public.laundry_saved_slot_booking_searches
  from public, anon;
revoke all on public.laundry_saved_slot_booking_searches
  from authenticated;
grant select on public.laundry_saved_slot_booking_searches
  to authenticated;
drop policy if exists
  "Own laundry saved slot booking searches only"
  on public.laundry_saved_slot_booking_searches;
create policy
  "Own laundry saved slot booking searches only"
  on public.laundry_saved_slot_booking_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'laundry_saved_slot_booking_searches')
  then
    alter publication supabase_realtime add table
      public.laundry_saved_slot_booking_searches;
  end if;
end $$;

create or replace function
  public.laundry_saved_slot_booking_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'laundry_saved_slot_booking_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.laundry_saved_slot_booking_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.laundry_saved_slot_booking_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_slot_booking_enabled();
$$;
revoke all on function
  public.laundry_saved_slot_booking_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- slot bookings only (same recent window
-- as the other saved searches) whose day,
-- slot, load type or status contains the
-- keyword (a chosen load type or day
-- restricts), with the queue or waitlist
-- position by booking time exactly as
-- slot booking shows it to you. No
-- booking id and other people's bookings
-- are never in the payload. None while
-- off or while slot booking is off.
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

-- Add or edit your own saved search.
-- Load type must be a central load type
-- (or empty for any) and day a central
-- day (or empty for any day).
create or replace function
  public.save_laundry_saved_slot_booking_search(
    p_id uuid,
    p_keyword text,
    p_load_type text,
    p_day text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_load text := btrim(coalesce(p_load_type, ''));
  v_day text := btrim(coalesce(p_day, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .laundry_saved_slot_booking_searches_enabled()
      or not public
        .laundry_saved_slot_booking_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_load not in ('', 'Regular', 'Whites',
        'Delicates', 'Heavy / bedding', 'Small load')
      or v_day not in ('', 'monday', 'tuesday',
        'wednesday', 'thursday', 'friday',
        'saturday', 'sunday') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.laundry_saved_slot_booking_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.laundry_saved_slot_booking_searches (
        user_id, keyword, load_type, day)
    values (v_me, v_keyword, v_load, v_day)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'laundry_saved_slot_booking_searches_added');
    perform public.bump_daily_stat(
      'laundry_saved_slot_booking_searches_added');
  else
    update public.laundry_saved_slot_booking_searches
    set keyword = v_keyword,
        load_type = v_load,
        day = v_day,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'laundry_saved_slot_booking_searches_edited');
    perform public.bump_daily_stat(
      'laundry_saved_slot_booking_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_laundry_saved_slot_booking_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_laundry_saved_slot_booking_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_laundry_saved_slot_booking_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.laundry_saved_slot_booking_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_slot_booking_searches_deleted');
  perform public.bump_daily_stat(
    'laundry_saved_slot_booking_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_laundry_saved_slot_booking_search(uuid)
  from public, anon;
grant execute on function
  public.delete_laundry_saved_slot_booking_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_laundry_saved_slot_booking_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedSlotBookingSearchesNow',
      (select count(*)
        from public.laundry_saved_slot_booking_searches),
    'laundrySavedSlotBookingSearchPeopleNow',
      (select count(distinct user_id)
        from public.laundry_saved_slot_booking_searches),
    'laundrySavedSlotBookingSearchesAdded',
      public.lifetime_stat(
        'laundry_saved_slot_booking_searches_added'),
    'laundrySavedSlotBookingSearchesAddedToday',
      public.daily_stat(
        'laundry_saved_slot_booking_searches_added'),
    'laundrySavedSlotBookingSearchesEdited',
      public.lifetime_stat(
        'laundry_saved_slot_booking_searches_edited'),
    'laundrySavedSlotBookingSearchesDeleted',
      public.lifetime_stat(
        'laundry_saved_slot_booking_searches_deleted'),
    'laundrySavedSlotBookingSearchViews',
      public.lifetime_stat(
        'laundry_saved_slot_booking_searches_views'),
    'laundrySavedSlotBookingSearchViewsToday',
      public.daily_stat(
        'laundry_saved_slot_booking_searches_views'));
end;
$$;
revoke all on function
  public.admin_laundry_saved_slot_booking_search_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_saved_slot_booking_search_stats()
  to authenticated;

create or replace function
  public.mess_saved_meal_token_search_meal_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_saved_meal_token_searches_enabled()
    and public
      .mess_saved_meal_token_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'mess_saved_meal_token_searches_meal_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.mess_saved_meal_token_search_meal_filter_enabled()
  from public, anon, authenticated;

-- Mess saved meal-token searches read
-- gains the meal filter toggle state
-- (v687 SMALL); otherwise the v686
-- read is unchanged.
create or replace function
  public.my_mess_saved_meal_token_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .mess_saved_meal_token_searches_enabled();
  v_parent boolean := public
    .mess_saved_meal_token_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'mess_saved_meal_token_searches_views');
    perform public.bump_daily_stat(
      'mess_saved_meal_token_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'mealFilterEnabled', public
      .mess_saved_meal_token_search_meal_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'meal', s.meal,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'meal', t.meal,
                  'date', to_char(t.token_date,
                    'YYYY-MM-DD'),
                  'slotLabel', t.slot_label,
                  'status', t.status,
                  'position', case when t.status in (
                      'booked', 'waitlisted') then (
                    select count(*)
                    from public.mess_meal_tokens q
                    where q.meal = t.meal
                      and q.token_date = t.token_date
                      and q.slot_key = t.slot_key
                      and q.status in
                        ('booked', 'waitlisted')
                      and q.seq <= t.seq)
                    else null end)
                order by t.token_date, t.meal,
                  t.slot_key, t.seq)
              from public.mess_meal_tokens t
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where t.user_id = v_me
                and t.token_date >= v_today - 30
                and (s.meal = '' or t.meal = s.meal)
                and (
                  lower(t.meal) like
                    '%' || k.kw || '%'
                  or lower(case t.meal
                       when 'breakfast' then 'Breakfast'
                       when 'lunch' then 'Lunch'
                       when 'snacks' then 'Snacks'
                       when 'dinner' then 'Dinner'
                       else t.meal end) like
                    '%' || k.kw || '%'
                  or lower(t.slot_label) like
                    '%' || k.kw || '%'
                  or lower(t.status) like
                    '%' || k.kw || '%'
                  or lower(case t.status
                       when 'booked' then 'Booked'
                       when 'waitlisted'
                         then 'Waitlisted'
                       when 'served' then 'Served'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'no_show' then 'No-show'
                       else t.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.mess_saved_meal_token_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_mess_saved_meal_token_searches(boolean)
  from public, anon;
grant execute on function
  public.my_mess_saved_meal_token_searches(boolean)
  to authenticated;


-- Count a meal-filter use; never
-- which meal.
create or replace function
  public.record_mess_saved_meal_token_search_meal_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .mess_saved_meal_token_search_meal_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_meal_token_search_meal_filter_uses');
  perform public.bump_daily_stat(
    'mess_saved_meal_token_search_meal_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_mess_saved_meal_token_search_meal_filter()
  from public, anon;
grant execute on function
  public.record_mess_saved_meal_token_search_meal_filter()
  to authenticated;

create or replace function
  public.admin_mess_saved_meal_token_search_meal_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedMealTokenSearchMealFilterUses',
      public.lifetime_stat(
        'mess_saved_meal_token_search_meal_filter_uses'),
    'messSavedMealTokenSearchMealFilterUsesToday',
      public.daily_stat(
        'mess_saved_meal_token_search_meal_filter_uses'));
end;
$$;
revoke all on function
  public.admin_mess_saved_meal_token_search_meal_filter_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_meal_token_search_meal_filter_stats()
  to authenticated;
