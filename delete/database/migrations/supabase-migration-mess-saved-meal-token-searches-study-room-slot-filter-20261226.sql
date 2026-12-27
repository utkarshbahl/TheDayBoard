-- Mess saved meal-token searches
-- (v686 BIG) + Academics saved
-- study-room search slot filter
-- (v686 SMALL). Saved meal-token
-- searches: a signed-in person keeps
-- their own searches only (a keyword
-- plus an optional central meal); the
-- line naming their own meal tokens
-- that match (keyword in the meal,
-- slot or status; a chosen meal
-- restricts), with meal, date, slot
-- and status/queue position exactly as
-- the meal token queue shows them to
-- that person, is worked out on open
-- on the server from their own tokens
-- only -- the token code/id and other
-- people's tokens are never in the
-- payload. Nothing about a match is
-- stored and no alerts are sent. Slot
-- filter: plain All plus each central
-- slot present in your own saved
-- study-room searches (any-slot
-- searches only under All), central
-- slot order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which slot.
-- Lifetime counters only grow. Bounds
-- mirror MESS_MENU.savedMealTokenSearches,
-- MESS_MENU.mealToken,
-- ACADEMICS.savedStudyRoomSearches and
-- ACADEMICS.savedStudyRoomSearches
-- .slotFilter.

insert into public.site_settings (key, value) values
  ('mess_saved_meal_token_searches_enabled',
    'true'),
  ('academics_saved_study_room_searches_slot_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_saved_meal_token_searches_added', 0),
  ('mess_saved_meal_token_searches_edited', 0),
  ('mess_saved_meal_token_searches_deleted', 0),
  ('mess_saved_meal_token_searches_views', 0),
  ('academics_saved_study_room_search_slot_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.mess_saved_meal_token_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  meal text not null default ''
    check (meal in ('', 'breakfast', 'lunch',
      'snacks', 'dinner')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  mess_saved_meal_token_searches_user_idx
  on public.mess_saved_meal_token_searches
  (user_id, created_at desc);

alter table public.mess_saved_meal_token_searches
  enable row level security;
revoke all on public.mess_saved_meal_token_searches
  from public, anon;
revoke all on public.mess_saved_meal_token_searches
  from authenticated;
grant select on public.mess_saved_meal_token_searches
  to authenticated;
drop policy if exists
  "Own mess saved meal token searches only"
  on public.mess_saved_meal_token_searches;
create policy
  "Own mess saved meal token searches only"
  on public.mess_saved_meal_token_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_saved_meal_token_searches')
  then
    alter publication supabase_realtime add table
      public.mess_saved_meal_token_searches;
  end if;
end $$;

create or replace function
  public.mess_saved_meal_token_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'mess_saved_meal_token_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.mess_saved_meal_token_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.mess_saved_meal_token_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_meal_token_enabled();
$$;
revoke all on function
  public.mess_saved_meal_token_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- meal tokens only (same recent window
-- the queue read shows you) whose meal,
-- slot or status contains the keyword (a
-- chosen meal restricts), with the queue
-- position by booking time for booked or
-- waitlisted tokens. The token code/id,
-- slot key and other people's tokens are
-- never in the payload. None while off or
-- while the meal token queue is off.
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

-- Add or edit your own saved search.
-- Meal must be a central meal (or empty
-- for any meal).
create or replace function
  public.save_mess_saved_meal_token_search(
    p_id uuid,
    p_keyword text,
    p_meal text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_meal text := btrim(coalesce(p_meal, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .mess_saved_meal_token_searches_enabled()
      or not public
        .mess_saved_meal_token_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_meal not in ('', 'breakfast', 'lunch',
        'snacks', 'dinner') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.mess_saved_meal_token_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.mess_saved_meal_token_searches (
        user_id, keyword, meal)
    values (v_me, v_keyword, v_meal)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'mess_saved_meal_token_searches_added');
    perform public.bump_daily_stat(
      'mess_saved_meal_token_searches_added');
  else
    update public.mess_saved_meal_token_searches
    set keyword = v_keyword,
        meal = v_meal,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'mess_saved_meal_token_searches_edited');
    perform public.bump_daily_stat(
      'mess_saved_meal_token_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_mess_saved_meal_token_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_mess_saved_meal_token_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_mess_saved_meal_token_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.mess_saved_meal_token_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_meal_token_searches_deleted');
  perform public.bump_daily_stat(
    'mess_saved_meal_token_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_mess_saved_meal_token_search(uuid)
  from public, anon;
grant execute on function
  public.delete_mess_saved_meal_token_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_mess_saved_meal_token_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedMealTokenSearchesNow',
      (select count(*)
        from public.mess_saved_meal_token_searches),
    'messSavedMealTokenSearchPeopleNow',
      (select count(distinct user_id)
        from public.mess_saved_meal_token_searches),
    'messSavedMealTokenSearchesAdded',
      public.lifetime_stat(
        'mess_saved_meal_token_searches_added'),
    'messSavedMealTokenSearchesAddedToday',
      public.daily_stat(
        'mess_saved_meal_token_searches_added'),
    'messSavedMealTokenSearchesEdited',
      public.lifetime_stat(
        'mess_saved_meal_token_searches_edited'),
    'messSavedMealTokenSearchesDeleted',
      public.lifetime_stat(
        'mess_saved_meal_token_searches_deleted'),
    'messSavedMealTokenSearchViews',
      public.lifetime_stat(
        'mess_saved_meal_token_searches_views'),
    'messSavedMealTokenSearchViewsToday',
      public.daily_stat(
        'mess_saved_meal_token_searches_views'));
end;
$$;
revoke all on function
  public.admin_mess_saved_meal_token_search_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_meal_token_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_study_room_search_slot_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_study_room_searches_enabled()
    and public
      .academics_saved_study_room_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_study_room_searches_slot_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_study_room_search_slot_filter_enabled()
  from public, anon, authenticated;

-- Academics saved study-room searches
-- read gains the slot filter toggle
-- state (v686 SMALL); otherwise the
-- v685 read is unchanged.
create or replace function
  public.my_academics_saved_study_room_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_study_room_searches_enabled();
  v_parent boolean := public
    .academics_saved_study_room_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
  v_rooms jsonb := public.academics_study_room_rooms();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_study_room_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_study_room_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'slotFilterEnabled', public
      .academics_saved_study_room_search_slot_filter_enabled(),
    'rooms', v_rooms,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'roomKey', s.room_key,
          'slot', s.slot_key,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', room ->> 'name',
                  'capacity',
                    (room ->> 'capacity')::integer,
                  'slots', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'slot', slot_key,
                        'seatsLeft', greatest(0,
                          (room ->> 'capacity')::integer
                          - coalesce((
                            select sum(b.group_size)
                            from public
                              .academics_study_room_bookings b
                            where b.room_key =
                                room ->> 'key'
                              and b.booking_date = v_today
                              and b.slot_key = slot_key
                              and b.status in
                                ('booked', 'started')), 0)))
                      order by slot_key)
                    from unnest(array['08-10', '10-12',
                      '12-14', '14-16', '16-18',
                      '18-20', '20-22']) as slot_key
                    where s.slot_key = ''
                      or slot_key = s.slot_key),
                    '[]'::jsonb))
                order by room ->> 'name')
              from jsonb_array_elements(v_rooms) room
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.room_key = ''
                  or room ->> 'key' = s.room_key)
                and lower(room ->> 'name') like
                  '%' || k.kw || '%')
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_study_room_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_study_room_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_study_room_searches(boolean)
  to authenticated;

-- Count a slot-filter use; never
-- which slot.
create or replace function
  public.record_academics_saved_study_room_search_slot_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_study_room_search_slot_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_study_room_search_slot_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_study_room_search_slot_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_study_room_search_slot_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_study_room_search_slot_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_study_room_search_slot_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedStudyRoomSearchSlotFilterUses',
      public.lifetime_stat(
        'academics_saved_study_room_search_slot_filter_uses'),
    'academicsSavedStudyRoomSearchSlotFilterUsesToday',
      public.daily_stat(
        'academics_saved_study_room_search_slot_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_study_room_search_slot_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_study_room_search_slot_filter_stats()
  to authenticated;
