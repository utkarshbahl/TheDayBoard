-- Academics saved study-room searches
-- (v685 BIG) + Clubs saved equipment
-- search category filter (v685 SMALL).
-- Saved study-room searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional bookable
-- space from the Admin config and an
-- optional central time slot); the line
-- naming the spaces that match (keyword
-- in the space name; a chosen space or
-- slot restricts), with capacity and
-- today's seats left per slot exactly as
-- the booking panel shows them, is
-- worked out on open on the server from
-- the same Admin spaces and the same
-- seats-left availability -- other
-- people's bookings and names are never
-- in the payload. Nothing about a match
-- is stored and no alerts are sent.
-- Category filter: plain All plus each
-- central equipment category present in
-- your own saved equipment searches
-- (any-category searches only under
-- All), central category order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which category. Lifetime
-- counters only grow. Bounds mirror
-- ACADEMICS.savedStudyRoomSearches,
-- ACADEMICS.studyRoomSlots,
-- CLUBS.savedEquipmentSearches and
-- CLUBS.savedEquipmentSearches
-- .categoryFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_study_room_searches_enabled',
    'true'),
  ('clubs_saved_equipment_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_study_room_searches_added', 0),
  ('academics_saved_study_room_searches_edited', 0),
  ('academics_saved_study_room_searches_deleted', 0),
  ('academics_saved_study_room_searches_views', 0),
  ('clubs_saved_equipment_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_study_room_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  room_key text not null default ''
    check (char_length(room_key) <= 80),
  slot_key text not null default ''
    check (slot_key in ('', '08-10', '10-12',
      '12-14', '14-16', '16-18', '18-20', '20-22')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_study_room_searches_user_idx
  on public.academics_saved_study_room_searches
  (user_id, created_at desc);

alter table public.academics_saved_study_room_searches
  enable row level security;
revoke all on public.academics_saved_study_room_searches
  from public, anon;
revoke all on public.academics_saved_study_room_searches
  from authenticated;
grant select on public.academics_saved_study_room_searches
  to authenticated;
drop policy if exists
  "Own academics saved study room searches only"
  on public.academics_saved_study_room_searches;
create policy
  "Own academics saved study room searches only"
  on public.academics_saved_study_room_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_study_room_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_study_room_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_study_room_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_study_room_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_study_room_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_study_room_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_study_room_slots_enabled();
$$;
revoke all on function
  public.academics_saved_study_room_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off), plus the Admin
-- spaces the booking panel shows so the
-- space picker needs no duplicate list.
-- Matches are those same spaces whose
-- name contains the keyword (a chosen
-- space or slot restricts), with the
-- capacity and today's seats left per
-- relevant slot from the same booked or
-- started seats the booking panel's
-- seats-left availability uses. Booking
-- details and names are never in the
-- payload. None while off or while room
-- slot booking is off.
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

-- Add or edit your own saved search.
-- Space must come from the current
-- Admin spaces (or be empty for any
-- space) and slot from the central
-- slots (or empty for any slot).
create or replace function
  public.save_academics_saved_study_room_search(
    p_id uuid,
    p_keyword text,
    p_room_key text,
    p_slot text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_room text := btrim(coalesce(p_room_key, ''));
  v_slot text := btrim(coalesce(p_slot, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_study_room_searches_enabled()
      or not public
        .academics_saved_study_room_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_slot not in ('', '08-10', '10-12',
        '12-14', '14-16', '16-18', '18-20', '20-22')
      or (v_room <> '' and not exists (
        select 1 from jsonb_array_elements(
          public.academics_study_room_rooms()) room
        where room ->> 'key' = v_room)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_study_room_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_study_room_searches (
        user_id, keyword, room_key, slot_key)
    values (v_me, v_keyword, v_room, v_slot)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_study_room_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_study_room_searches_added');
  else
    update public.academics_saved_study_room_searches
    set keyword = v_keyword,
        room_key = v_room,
        slot_key = v_slot,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_study_room_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_study_room_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_study_room_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_study_room_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_study_room_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_study_room_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_study_room_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_study_room_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_study_room_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_study_room_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_study_room_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedStudyRoomSearchesNow',
      (select count(*)
        from public.academics_saved_study_room_searches),
    'academicsSavedStudyRoomSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_study_room_searches),
    'academicsSavedStudyRoomSearchesAdded',
      public.lifetime_stat(
        'academics_saved_study_room_searches_added'),
    'academicsSavedStudyRoomSearchesAddedToday',
      public.daily_stat(
        'academics_saved_study_room_searches_added'),
    'academicsSavedStudyRoomSearchesEdited',
      public.lifetime_stat(
        'academics_saved_study_room_searches_edited'),
    'academicsSavedStudyRoomSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_study_room_searches_deleted'),
    'academicsSavedStudyRoomSearchViews',
      public.lifetime_stat(
        'academics_saved_study_room_searches_views'),
    'academicsSavedStudyRoomSearchViewsToday',
      public.daily_stat(
        'academics_saved_study_room_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_study_room_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_study_room_search_stats()
  to authenticated;

create or replace function
  public.clubs_saved_equipment_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_saved_equipment_searches_enabled()
    and public
      .clubs_saved_equipment_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'clubs_saved_equipment_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.clubs_saved_equipment_search_category_filter_enabled()
  from public, anon, authenticated;

-- Clubs saved equipment searches read
-- gains the category filter toggle
-- state (v685 SMALL); otherwise the
-- v684 read is unchanged.
create or replace function
  public.my_clubs_saved_equipment_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_equipment_searches_enabled();
  v_parent boolean := public
    .clubs_saved_equipment_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_equipment_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_equipment_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .clubs_saved_equipment_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'clubSlug', s.club_slug,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', i.name,
                  'clubSlug', i.club_slug,
                  'category', i.category,
                  'quantity', i.quantity,
                  'available', greatest(0, i.quantity
                    - public.club_equipment_committed(
                        i.id)),
                  'status', i.status)
                order by i.created_at desc, i.id)
              from public.club_equipment_items i
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (i.organiser_id = v_me
                  or (i.status = 'active'
                    and not public
                      .club_equipment_blocked(
                        i.organiser_id, v_me)))
                and (s.category = ''
                  or i.category = s.category)
                and (s.club_slug = ''
                  or i.club_slug = s.club_slug)
                and (
                  lower(i.name) like
                    '%' || k.kw || '%'
                  or lower(i.club_slug) like
                    '%' || k.kw || '%'
                  or lower(replace(i.club_slug,
                      '-', ' ')) like
                    '%' || k.kw || '%'
                  or lower(case i.club_slug
                       when 'e-cell' then 'E-Cell'
                       when 'tedx' then 'TEDx'
                       else replace(i.club_slug, '-',
                         ' ') end) like
                    '%' || k.kw || '%'
                  or lower(i.category) like
                    '%' || k.kw || '%'
                  or lower(public
                      .clubs_equipment_category_label(
                        i.category))
                    like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_equipment_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_equipment_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_equipment_searches(boolean)
  to authenticated;

-- Count a category-filter use; never
-- which category.
create or replace function
  public.record_clubs_saved_equipment_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .clubs_saved_equipment_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_equipment_search_category_filter_uses');
  perform public.bump_daily_stat(
    'clubs_saved_equipment_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_saved_equipment_search_category_filter()
  from public, anon;
grant execute on function
  public.record_clubs_saved_equipment_search_category_filter()
  to authenticated;

create or replace function
  public.admin_clubs_saved_equipment_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedEquipmentSearchCategoryFilterUses',
      public.lifetime_stat(
        'clubs_saved_equipment_search_category_filter_uses'),
    'clubsSavedEquipmentSearchCategoryFilterUsesToday',
      public.daily_stat(
        'clubs_saved_equipment_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_equipment_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_equipment_search_category_filter_stats()
  to authenticated;
