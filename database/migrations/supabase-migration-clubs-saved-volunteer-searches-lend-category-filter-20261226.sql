-- Clubs saved volunteer searches (v704
-- BIG) + People saved lend search
-- category filter (v704 SMALL). Saved
-- volunteer searches: a signed-in person
-- keeps their own searches only (a
-- keyword plus an optional central club
-- and/or their own signup status from
-- the central volunteer lists); the line
-- naming volunteer calls/shifts exactly
-- as the board lets them see them
-- (title, role, club, date, shift and
-- status as the board shows them;
-- keyword matches title, role, club or
-- status; a chosen club or status
-- restricts) is worked out on open on
-- the server reusing board visibility:
-- open calls still to come, own calls
-- and calls they signed up for, blocked
-- pairs excluded. Signup names and
-- notes are never in the payload.
-- Nothing about a match is stored and
-- no alerts are sent. Category filter:
-- plain All plus each central lend &
-- borrow category present in your own
-- saved lend searches (any-category
-- searches only under All), central
-- category order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which category.
-- Lifetime counters only grow. Bounds
-- mirror CLUBS.savedVolunteerSearches,
-- CLUBS.volunteerShifts, CLUBS.items,
-- PEOPLE.lendBorrow.savedSearches and
-- PEOPLE.lendBorrow.savedSearches
-- .categoryFilter.

insert into public.site_settings (key, value) values
  ('clubs_saved_volunteer_searches_enabled', 'true'),
  ('people_saved_lend_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_volunteer_searches_added', 0),
  ('clubs_saved_volunteer_searches_edited', 0),
  ('clubs_saved_volunteer_searches_deleted', 0),
  ('clubs_saved_volunteer_searches_views', 0),
  ('people_saved_lend_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.clubs_saved_volunteer_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  club_slug text not null default ''
    check (char_length(club_slug) <= 80),
  status text not null default ''
    check (status in ('', 'pending', 'approved',
      'declined', 'withdrawn', 'checked_in',
      'no_show')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  clubs_saved_volunteer_searches_user_idx
  on public.clubs_saved_volunteer_searches
  (user_id, created_at desc);

alter table public.clubs_saved_volunteer_searches
  enable row level security;
revoke all on public.clubs_saved_volunteer_searches
  from public, anon;
revoke all on public.clubs_saved_volunteer_searches
  from authenticated;
grant select on public.clubs_saved_volunteer_searches
  to authenticated;
drop policy if exists
  "Own clubs saved volunteer searches only"
  on public.clubs_saved_volunteer_searches;
create policy
  "Own clubs saved volunteer searches only"
  on public.clubs_saved_volunteer_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'clubs_saved_volunteer_searches')
  then
    alter publication supabase_realtime add table
      public.clubs_saved_volunteer_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_volunteer_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_saved_volunteer_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_volunteer_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.clubs_saved_volunteer_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_volunteer_enabled();
$$;
revoke all on function
  public.clubs_saved_volunteer_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are volunteer
-- shifts exactly as the board lets you
-- see them: title, role, club, date,
-- shift and status. Open calls still to
-- come, own calls and calls you signed
-- up for; blocked pairs excluded. Signup
-- names and notes are never in the
-- payload. None while off or while
-- volunteer shifts are off.
create or replace function
  public.my_clubs_saved_volunteer_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .clubs_saved_volunteer_searches_enabled();
  v_parent boolean := public
    .clubs_saved_volunteer_searches_parent_enabled();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_volunteer_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_volunteer_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'clubSlug', s.club_slug,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', c.title,
                  'role', sh.role,
                  'clubSlug', c.club_slug,
                  'date', c.event_date,
                  'start', sh.start_time,
                  'end', sh.end_time,
                  'status', coalesce(sg.status, ''),
                  'callStatus', c.status)
                order by c.event_date, sh.start_time,
                  c.title, sh.role)
              from public.club_volunteer_calls c
              join public.club_volunteer_shifts sh
                on sh.call_id = c.id
              left join public.club_volunteer_signups sg
                on sg.shift_id = sh.id
               and sg.user_id = v_me
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (c.organizer_id = v_me
                  or not public.club_volunteer_blocked(
                    c.organizer_id))
                and ((c.status = 'open'
                      and c.event_date >= v_today)
                  or c.organizer_id = v_me
                  or exists (select 1
                    from public.club_volunteer_signups ms
                    join public.club_volunteer_shifts msh
                      on msh.id = ms.shift_id
                    where msh.call_id = c.id
                      and ms.user_id = v_me))
                and (s.club_slug = ''
                  or c.club_slug = s.club_slug)
                and (s.status = ''
                  or sg.status = s.status)
                and (lower(c.title) like
                      '%' || k.kw || '%'
                  or lower(sh.role) like
                      '%' || k.kw || '%'
                  or lower(c.club_slug) like
                      '%' || k.kw || '%'
                  or lower(replace(c.club_slug, '-', ' '))
                      like '%' || k.kw || '%'
                  or lower(coalesce(sg.status, '')) like
                      '%' || k.kw || '%'
                  or lower(case sg.status
                       when 'pending' then 'Waiting'
                       when 'approved' then 'Approved'
                       when 'declined' then 'Declined'
                       when 'withdrawn' then 'Withdrawn'
                       when 'checked_in' then 'Checked in'
                       when 'no_show' then 'No-show'
                       else '' end) like
                    '%' || k.kw || '%'
                  or (c.status = 'closed'
                      and lower('Closed') like
                        '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_volunteer_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_volunteer_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_volunteer_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Club and status are central volunteer
-- values (or empty for any).
create or replace function
  public.save_clubs_saved_volunteer_search(
    p_id uuid,
    p_keyword text,
    p_club_slug text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_club text := btrim(coalesce(p_club_slug, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.clubs_saved_volunteer_searches_enabled()
      or not public
        .clubs_saved_volunteer_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or (v_club <> '' and not (v_club
        = any (public.club_volunteer_club_slugs())))
      or v_status not in ('', 'pending', 'approved',
        'declined', 'withdrawn', 'checked_in',
        'no_show') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.clubs_saved_volunteer_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.clubs_saved_volunteer_searches (
        user_id, keyword, club_slug, status)
    values (v_me, v_keyword, v_club, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_volunteer_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_volunteer_searches_added');
  else
    update public.clubs_saved_volunteer_searches
    set keyword = v_keyword,
        club_slug = v_club,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_volunteer_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_volunteer_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_clubs_saved_volunteer_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_clubs_saved_volunteer_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_clubs_saved_volunteer_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.clubs_saved_volunteer_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_volunteer_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_volunteer_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_volunteer_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_volunteer_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_volunteer_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedVolunteerSearchesNow',
      (select count(*)
        from public.clubs_saved_volunteer_searches),
    'clubsSavedVolunteerSearchPeopleNow',
      (select count(distinct user_id)
        from public.clubs_saved_volunteer_searches),
    'clubsSavedVolunteerSearchesAdded',
      public.lifetime_stat(
        'clubs_saved_volunteer_searches_added'),
    'clubsSavedVolunteerSearchesAddedToday',
      public.daily_stat(
        'clubs_saved_volunteer_searches_added'),
    'clubsSavedVolunteerSearchesEdited',
      public.lifetime_stat(
        'clubs_saved_volunteer_searches_edited'),
    'clubsSavedVolunteerSearchesDeleted',
      public.lifetime_stat(
        'clubs_saved_volunteer_searches_deleted'),
    'clubsSavedVolunteerSearchViews',
      public.lifetime_stat(
        'clubs_saved_volunteer_searches_views'),
    'clubsSavedVolunteerSearchViewsToday',
      public.daily_stat(
        'clubs_saved_volunteer_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_volunteer_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_volunteer_search_stats()
  to authenticated;

create or replace function
  public
    .people_saved_lend_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_saved_lend_searches_enabled()
    and public.people_saved_lend_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_saved_lend_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .people_saved_lend_search_category_filter_enabled()
  from public, anon, authenticated;

-- Saved lend searches read gains the
-- category filter toggle state (v704
-- SMALL); otherwise the v703 read is
-- unchanged.
create or replace function
  public.my_people_saved_lend_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_lend_searches_enabled();
  v_parent boolean := public
    .people_saved_lend_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_lend_searches_views');
    perform public.bump_daily_stat(
      'people_saved_lend_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .people_saved_lend_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'kind', s.kind,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', p.title,
                  'category', p.category,
                  'kind', p.kind,
                  'status', p.status,
                  'posterUsername',
                    coalesce(op.username, ''))
                order by p.created_at desc, p.id)
              from public.people_lend_borrow_posts p
              join public.user_profiles op
                on op.id = p.owner_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (p.owner_id = v_me
                  or (p.status = 'active'
                      and op.is_active = true
                      and op.is_discoverable = true
                      and op.username is not null
                      and not exists (
                        select 1
                        from public.user_blocks b
                        where (b.blocker_id = v_me
                               and b.blocked_id =
                                 p.owner_id)
                           or (b.blocker_id =
                                 p.owner_id
                               and b.blocked_id =
                                 v_me))))
                and (s.category = ''
                  or p.category = s.category)
                and (s.kind = '' or p.kind = s.kind)
                and (s.status = ''
                  or p.status = s.status)
                and (lower(p.title) like
                      '%' || k.kw || '%'
                  or lower(p.category) like
                      '%' || k.kw || '%'
                  or lower(coalesce(op.username, ''))
                    like '%' || k.kw || '%'
                  or lower(p.status) like
                      '%' || k.kw || '%'
                  or lower(case p.status
                       when 'active' then 'Active'
                       when 'closed' then 'Closed'
                       else p.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_lend_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_lend_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_lend_searches(boolean)
  to authenticated;

-- Count a category-filter use; never
-- which category.
create or replace function
  public.record_people_saved_lend_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_saved_lend_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_lend_search_category_filter_uses');
  perform public.bump_daily_stat(
    'people_saved_lend_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_saved_lend_search_category_filter()
  from public, anon;
grant execute on function
  public.record_people_saved_lend_search_category_filter()
  to authenticated;

create or replace function
  public
    .admin_people_saved_lend_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedLendSearchCategoryFilterUses',
      public.lifetime_stat(
        'people_saved_lend_search_category_filter_uses'),
    'peopleSavedLendSearchCategoryFilterUsesToday',
      public.daily_stat(
        'people_saved_lend_search_category_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_people_saved_lend_search_category_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_people_saved_lend_search_category_filter_stats()
  to authenticated;
