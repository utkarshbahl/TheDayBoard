-- Mess saved group-meal searches
-- (v726 BIG) + Bus saved group-trip
-- search status filter (v726 SMALL).
-- Saved group-meal searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central group meal status wording
-- Upcoming/Past/Cancelled); the line
-- naming only meal groups they
-- created or are a member of (meal,
-- date and status only; keyword
-- matches meal or status; a chosen
-- status restricts) is worked out
-- on open on the server for the
-- owner only. Group code, other
-- members, coming marks and notes
-- are never matched on and never in
-- the payload; no aggregate counts.
-- Nothing about a match is stored
-- and no alerts are sent.
-- Status filter: plain All plus
-- each status present in your own
-- saved group-trip searches
-- (any-status only under All),
-- central order, composing with
-- the own-search text. Only a
-- count of uses is recorded, never
-- which status. Lifetime counters
-- only grow. Bounds mirror
-- MESS_MENU.groupMealPlan
-- .savedSearches, MESS_MENU
-- .groupMealPlan.statusLabels and
-- BUS_LIVE.group.tripBoard
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('mess_saved_group_meal_searches_enabled',
    'true'),
  ('bus_saved_group_trip_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_saved_group_meal_searches_added', 0),
  ('mess_saved_group_meal_searches_edited', 0),
  ('mess_saved_group_meal_searches_deleted', 0),
  ('mess_saved_group_meal_searches_views', 0),
  ('bus_saved_group_trip_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.mess_saved_group_meal_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'upcoming', 'past',
      'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  mess_saved_group_meal_searches_user_idx
  on public.mess_saved_group_meal_searches
  (user_id, created_at desc);

alter table
  public.mess_saved_group_meal_searches
  enable row level security;
revoke all on
  public.mess_saved_group_meal_searches
  from public, anon;
revoke all on
  public.mess_saved_group_meal_searches
  from authenticated;
grant select on
  public.mess_saved_group_meal_searches
  to authenticated;
drop policy if exists
  "Own mess saved group meal searches only"
  on public.mess_saved_group_meal_searches;
create policy
  "Own mess saved group meal searches only"
  on public.mess_saved_group_meal_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_saved_group_meal_searches')
  then
    alter publication supabase_realtime add table
      public.mess_saved_group_meal_searches;
  end if;
end $$;

create or replace function
  public.mess_saved_group_meal_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'mess_saved_group_meal_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.mess_saved_group_meal_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .mess_saved_group_meal_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_group_meal_plan_enabled();
$$;
revoke all on function
  public
    .mess_saved_group_meal_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- meal groups you created or are a
-- member of, meal, date and status
-- only. Group code, other members,
-- coming marks and notes are never
-- matched on
-- and never in the payload. None
-- while off or while the group meal
-- plan is off. Status: cancelled,
-- else past, else upcoming.
create or replace function
  public.my_mess_saved_group_meal_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .mess_saved_group_meal_searches_enabled();
  v_parent boolean := public
    .mess_saved_group_meal_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'mess_saved_group_meal_searches_views');
    perform public.bump_daily_stat(
      'mess_saved_group_meal_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'meal', t.meal,
                  'date', to_char(t.plan_date,
                    'YYYY-MM-DD'),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.plan_date, t.meal,
                  t.created_at, t.id)
              from public.mess_group_meal_plans t
              cross join lateral (select case
                when t.cancelled_at is not null
                  then 'cancelled'
                when t.plan_date <
                    (now() at time zone
                      'Asia/Kolkata')::date
                  then 'past'
                else 'upcoming' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public.mess_group_meal_members mine
                    where mine.plan_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.meal) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.mess_saved_group_meal_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_mess_saved_group_meal_searches(boolean)
  from public, anon;
grant execute on function
  public.my_mess_saved_group_meal_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central group meal
-- status (or empty for any status).
create or replace function
  public.save_mess_saved_group_meal_search(
    p_id uuid,
    p_keyword text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .mess_saved_group_meal_searches_enabled()
      or not public
        .mess_saved_group_meal_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'upcoming', 'past',
          'cancelled') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.mess_saved_group_meal_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.mess_saved_group_meal_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'mess_saved_group_meal_searches_added');
    perform public.bump_daily_stat(
      'mess_saved_group_meal_searches_added');
  else
    update public.mess_saved_group_meal_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'mess_saved_group_meal_searches_edited');
    perform public.bump_daily_stat(
      'mess_saved_group_meal_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_mess_saved_group_meal_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_mess_saved_group_meal_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_mess_saved_group_meal_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from
    public.mess_saved_group_meal_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_group_meal_searches_deleted');
  perform public.bump_daily_stat(
    'mess_saved_group_meal_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_mess_saved_group_meal_search(uuid)
  from public, anon;
grant execute on function
  public.delete_mess_saved_group_meal_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_mess_saved_group_meal_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedGroupMealSearchesNow',
      (select count(*)
        from public.mess_saved_group_meal_searches),
    'messSavedGroupMealSearchPeopleNow',
      (select count(distinct user_id)
        from public.mess_saved_group_meal_searches),
    'messSavedGroupMealSearchesAdded',
      public.lifetime_stat(
        'mess_saved_group_meal_searches_added'),
    'messSavedGroupMealSearchesAddedToday',
      public.daily_stat(
        'mess_saved_group_meal_searches_added'),
    'messSavedGroupMealSearchesEdited',
      public.lifetime_stat(
        'mess_saved_group_meal_searches_edited'),
    'messSavedGroupMealSearchesDeleted',
      public.lifetime_stat(
        'mess_saved_group_meal_searches_deleted'),
    'messSavedGroupMealSearchViews',
      public.lifetime_stat(
        'mess_saved_group_meal_searches_views'),
    'messSavedGroupMealSearchViewsToday',
      public.daily_stat(
        'mess_saved_group_meal_searches_views'));
end;
$$;
revoke all on function
  public.admin_mess_saved_group_meal_search_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_group_meal_search_stats()
  to authenticated;

create or replace function
  public
    .bus_saved_group_trip_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .bus_saved_group_trip_searches_enabled()
    and public
      .bus_saved_group_trip_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'bus_saved_group_trip_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .bus_saved_group_trip_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Saved group-trip searches read gains
-- the status filter toggle state (v726
-- SMALL); otherwise the v725 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only group trips you
-- planned or are a member of, route,
-- meeting stop, date, time and status
-- only. Trip code, other members,
-- notes and live riders are never
-- matched on and never in the payload.
-- None while off or while the group
-- trip board is off. Status:
-- cancelled, else past, else upcoming.
create or replace function
  public.my_bus_saved_group_trip_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .bus_saved_group_trip_searches_enabled();
  v_parent boolean := public
    .bus_saved_group_trip_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'bus_saved_group_trip_searches_views');
    perform public.bump_daily_stat(
      'bus_saved_group_trip_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .bus_saved_group_trip_searches_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'route', t.route,
                  'meetingStop', t.meeting_stop,
                  'date', to_char(t.trip_date,
                    'YYYY-MM-DD'),
                  'time', to_char(t.trip_time,
                    'HH24:MI'),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.trip_date, t.trip_time,
                  t.created_at, t.id)
              from public.bus_group_trips t
              cross join lateral (select case
                when t.cancelled_at is not null
                  then 'cancelled'
                when ((t.trip_date + t.trip_time)
                      at time zone 'Asia/Kolkata')
                    < now()
                  then 'past'
                else 'upcoming' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public.bus_group_trip_members mine
                    where mine.trip_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.route) like
                      '%' || k.kw || '%'
                  or lower(t.meeting_stop) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.bus_saved_group_trip_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_saved_group_trip_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_saved_group_trip_searches(boolean)
  to authenticated;


create or replace function
  public
    .record_bus_saved_group_trip_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .bus_saved_group_trip_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_group_trip_search_status_filter_uses');
  perform public.bump_daily_stat(
    'bus_saved_group_trip_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_bus_saved_group_trip_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_bus_saved_group_trip_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_bus_saved_group_trip_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedGroupTripSearchStatusFilterUses',
      public.lifetime_stat(
        'bus_saved_group_trip_search_status_filter_uses'),
    'busSavedGroupTripSearchStatusFilterUsesToday',
      public.daily_stat(
        'bus_saved_group_trip_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_bus_saved_group_trip_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_bus_saved_group_trip_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
