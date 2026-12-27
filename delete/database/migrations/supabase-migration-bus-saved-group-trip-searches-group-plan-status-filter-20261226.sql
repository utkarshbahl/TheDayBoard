-- Bus saved group-trip searches
-- (v725 BIG) + Messages saved
-- group-plan search status filter
-- (v725 SMALL).
-- Saved group-trip searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central group trip status wording
-- Upcoming/Past/Cancelled); the line
-- naming only group trips they
-- planned or are a member of (route,
-- meeting stop, date, time and
-- status only; keyword matches
-- route, meeting stop or status; a
-- chosen status restricts) is worked
-- out on open on the server for the
-- owner only. Trip code, other
-- members, notes and live riders are
-- never matched on and never in the
-- payload; no aggregate counts.
-- Nothing about a match is stored
-- and no alerts are sent.
-- Status filter: plain All plus
-- each status present in your own
-- saved group-plan searches
-- (any-status only under All),
-- central order, composing with
-- the own-search text. Only a
-- count of uses is recorded, never
-- which status. Lifetime counters
-- only grow. Bounds mirror
-- BUS_LIVE.group.tripBoard
-- .savedSearches, BUS_LIVE.group
-- .tripBoard.statusLabels and
-- MESSAGES.groupPlanBoard
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('bus_saved_group_trip_searches_enabled',
    'true'),
  ('private_message_saved_group_plan_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_saved_group_trip_searches_added', 0),
  ('bus_saved_group_trip_searches_edited', 0),
  ('bus_saved_group_trip_searches_deleted', 0),
  ('bus_saved_group_trip_searches_views', 0),
  ('message_saved_group_plan_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.bus_saved_group_trip_searches (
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
  bus_saved_group_trip_searches_user_idx
  on public.bus_saved_group_trip_searches
  (user_id, created_at desc);

alter table
  public.bus_saved_group_trip_searches
  enable row level security;
revoke all on
  public.bus_saved_group_trip_searches
  from public, anon;
revoke all on
  public.bus_saved_group_trip_searches
  from authenticated;
grant select on
  public.bus_saved_group_trip_searches
  to authenticated;
drop policy if exists
  "Own bus saved group trip searches only"
  on public.bus_saved_group_trip_searches;
create policy
  "Own bus saved group trip searches only"
  on public.bus_saved_group_trip_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'bus_saved_group_trip_searches')
  then
    alter publication supabase_realtime add table
      public.bus_saved_group_trip_searches;
  end if;
end $$;

create or replace function
  public.bus_saved_group_trip_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'bus_saved_group_trip_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.bus_saved_group_trip_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .bus_saved_group_trip_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_group_trip_board_enabled();
$$;
revoke all on function
  public
    .bus_saved_group_trip_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- group trips you planned or are a
-- member of, route, meeting stop,
-- date, time and status only. Trip
-- code, other members, notes and
-- live riders are never matched on
-- and never in the payload. None
-- while off or while the group trip
-- board is off. Status: cancelled,
-- else past, else upcoming.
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

-- Add or edit your own saved search.
-- Status is a central group trip
-- status (or empty for any status).
create or replace function
  public.save_bus_saved_group_trip_search(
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
        .bus_saved_group_trip_searches_enabled()
      or not public
        .bus_saved_group_trip_searches_parent_enabled()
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
        from public.bus_saved_group_trip_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.bus_saved_group_trip_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'bus_saved_group_trip_searches_added');
    perform public.bump_daily_stat(
      'bus_saved_group_trip_searches_added');
  else
    update public.bus_saved_group_trip_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'bus_saved_group_trip_searches_edited');
    perform public.bump_daily_stat(
      'bus_saved_group_trip_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_bus_saved_group_trip_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_bus_saved_group_trip_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_bus_saved_group_trip_search(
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
    public.bus_saved_group_trip_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_group_trip_searches_deleted');
  perform public.bump_daily_stat(
    'bus_saved_group_trip_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_bus_saved_group_trip_search(uuid)
  from public, anon;
grant execute on function
  public.delete_bus_saved_group_trip_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_bus_saved_group_trip_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedGroupTripSearchesNow',
      (select count(*)
        from public.bus_saved_group_trip_searches),
    'busSavedGroupTripSearchPeopleNow',
      (select count(distinct user_id)
        from public.bus_saved_group_trip_searches),
    'busSavedGroupTripSearchesAdded',
      public.lifetime_stat(
        'bus_saved_group_trip_searches_added'),
    'busSavedGroupTripSearchesAddedToday',
      public.daily_stat(
        'bus_saved_group_trip_searches_added'),
    'busSavedGroupTripSearchesEdited',
      public.lifetime_stat(
        'bus_saved_group_trip_searches_edited'),
    'busSavedGroupTripSearchesDeleted',
      public.lifetime_stat(
        'bus_saved_group_trip_searches_deleted'),
    'busSavedGroupTripSearchViews',
      public.lifetime_stat(
        'bus_saved_group_trip_searches_views'),
    'busSavedGroupTripSearchViewsToday',
      public.daily_stat(
        'bus_saved_group_trip_searches_views'));
end;
$$;
revoke all on function
  public.admin_bus_saved_group_trip_search_stats()
  from public, anon;
grant execute on function
  public.admin_bus_saved_group_trip_search_stats()
  to authenticated;

create or replace function
  public
    .message_saved_group_plan_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .message_saved_group_plan_searches_enabled()
    and public
      .message_saved_group_plan_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'private_message_saved_group_plan_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .message_saved_group_plan_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Saved group-plan searches read gains
-- the status filter toggle state (v725
-- SMALL); otherwise the v724 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only group plan boards
-- you started or are a member of
-- through the group chat, title,
-- place, date and status only. Other
-- members, checklist, notes and
-- message content are never matched
-- on and never in the payload. None
-- while off or while plan board is
-- off. Status: closed, else open.
create or replace function
  public.my_message_saved_group_plan_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .message_saved_group_plan_searches_enabled();
  v_parent boolean := public
    .message_saved_group_plan_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'message_saved_group_plan_searches_views');
    perform public.bump_daily_stat(
      'message_saved_group_plan_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .message_saved_group_plan_searches_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', t.title,
                  'place', t.place,
                  'date', to_char(t.plan_date,
                    'YYYY-MM-DD'),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.plan_date, t.created_at, t.id)
              from public.message_group_plan_boards t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public.conversation_members mine
                    where mine.conversation_id
                        = t.conversation_id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.title) like
                      '%' || k.kw || '%'
                  or lower(t.place) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.message_saved_group_plan_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_message_saved_group_plan_searches(boolean)
  from public, anon;
grant execute on function
  public.my_message_saved_group_plan_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_message_saved_group_plan_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .message_saved_group_plan_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'message_saved_group_plan_search_status_filter_uses');
  perform public.bump_daily_stat(
    'message_saved_group_plan_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_message_saved_group_plan_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_message_saved_group_plan_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_message_saved_group_plan_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageSavedGroupPlanSearchStatusFilterUses',
      public.lifetime_stat(
        'message_saved_group_plan_search_status_filter_uses'),
    'messageSavedGroupPlanSearchStatusFilterUsesToday',
      public.daily_stat(
        'message_saved_group_plan_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_message_saved_group_plan_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_message_saved_group_plan_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
