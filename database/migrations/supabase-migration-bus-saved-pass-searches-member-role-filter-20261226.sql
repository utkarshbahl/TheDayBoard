-- Bus saved pass searches (v667 BIG)
-- + Clubs saved member search role filter
-- (v667 SMALL). Saved pass searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional central pass
-- type); the line naming their own bus passes
-- that match (keyword in name, type or route
-- stops) is worked out on open on the server
-- from their own passes only -- name, type,
-- expiry, status and trips left as the tracker
-- shows them, never any pass id in a match --
-- nothing about a match is stored and no alerts
-- are sent. Role filter: plain All plus each
-- central role present in your own saved member
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- role. Lifetime counters only grow. Bounds
-- mirror BUS.savedPassSearches (types central
-- in BUS.passTracker) and
-- CLUBS.savedMemberSearches.roleFilter.

insert into public.site_settings (key, value) values
  ('bus_saved_pass_searches_enabled', 'true'),
  ('clubs_saved_member_searches_role_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('bus_saved_pass_searches_added', 0),
  ('bus_saved_pass_searches_edited', 0),
  ('bus_saved_pass_searches_deleted', 0),
  ('bus_saved_pass_searches_views', 0),
  ('clubs_saved_member_search_role_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.bus_saved_pass_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  pass_type text not null default ''
    check (pass_type in ('', 'monthly', 'semester',
      'trip_card', 'student', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  bus_saved_pass_searches_user_idx
  on public.bus_saved_pass_searches
  (user_id, created_at desc);

alter table public.bus_saved_pass_searches
  enable row level security;
revoke all on public.bus_saved_pass_searches
  from public, anon;
revoke all on public.bus_saved_pass_searches
  from authenticated;
grant select on public.bus_saved_pass_searches
  to authenticated;
drop policy if exists
  "Own bus saved pass searches only"
  on public.bus_saved_pass_searches;
create policy
  "Own bus saved pass searches only"
  on public.bus_saved_pass_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'bus_saved_pass_searches')
  then
    alter publication supabase_realtime add table
      public.bus_saved_pass_searches;
  end if;
end $$;

create or replace function
  public.bus_saved_pass_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_saved_pass_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.bus_saved_pass_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.bus_saved_pass_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_pass_tracker_enabled();
$$;
revoke all on function
  public.bus_saved_pass_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- bus passes, by name, type, expiry, status
-- (expired, used up, expiring within the central
-- 7 days, else active -- as the tracker derives
-- it) and trips left; none while off or while
-- the tracker is off.
create or replace function
  public.my_bus_saved_pass_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.bus_saved_pass_searches_enabled();
  v_parent boolean :=
    public.bus_saved_pass_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'bus_saved_pass_searches_views');
    perform public.bump_daily_stat(
      'bus_saved_pass_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'passType', s.pass_type,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', p.name,
                  'passType', p.pass_type,
                  'expiryDate', p.expiry_date,
                  'status', case
                    when p.expiry_date < v_today
                      then 'expired'
                    when p.trips_left is not null
                      and p.trips_left <= 0
                      then 'used_up'
                    when p.expiry_date - v_today
                      between 0 and 7
                      then 'expiring'
                    else 'active' end,
                  'tripsLeft', p.trips_left)
                order by p.expiry_date, p.name)
              from public.bus_passes p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.user_id = v_me
                and (s.pass_type = ''
                  or p.pass_type = s.pass_type)
                and (
                  lower(p.name) like
                    '%' || k.kw || '%'
                  or lower(p.pass_type) like
                    '%' || k.kw || '%'
                  or lower(replace(p.pass_type, '_', ' '))
                    like '%' || k.kw || '%'
                  or lower(case p.pass_type
                       when 'monthly' then 'Monthly pass'
                       when 'semester'
                         then 'Semester pass'
                       when 'trip_card' then 'Trip card'
                       when 'student' then 'Student pass'
                       else 'Other pass' end) like
                    '%' || k.kw || '%'
                  or lower(p.from_stop) like
                    '%' || k.kw || '%'
                  or lower(p.to_stop) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.bus_saved_pass_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_saved_pass_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_saved_pass_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_bus_saved_pass_search(
    p_id uuid,
    p_keyword text,
    p_pass_type text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_type text := btrim(coalesce(p_pass_type, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.bus_saved_pass_searches_enabled()
      or not public
        .bus_saved_pass_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_type not in ('', 'monthly', 'semester',
        'trip_card', 'student', 'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.bus_saved_pass_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.bus_saved_pass_searches (
      user_id, keyword, pass_type)
    values (v_me, v_keyword, v_type)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'bus_saved_pass_searches_added');
    perform public.bump_daily_stat(
      'bus_saved_pass_searches_added');
  else
    update public.bus_saved_pass_searches
    set keyword = v_keyword,
        pass_type = v_type,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'bus_saved_pass_searches_edited');
    perform public.bump_daily_stat(
      'bus_saved_pass_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_bus_saved_pass_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_bus_saved_pass_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_bus_saved_pass_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.bus_saved_pass_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_pass_searches_deleted');
  perform public.bump_daily_stat(
    'bus_saved_pass_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_bus_saved_pass_search(uuid)
  from public, anon;
grant execute on function
  public.delete_bus_saved_pass_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_bus_saved_pass_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedPassSearchesNow',
      (select count(*)
        from public.bus_saved_pass_searches),
    'busSavedPassSearchPeopleNow',
      (select count(distinct user_id)
        from public.bus_saved_pass_searches),
    'busSavedPassSearchesAdded',
      public.lifetime_stat(
        'bus_saved_pass_searches_added'),
    'busSavedPassSearchesAddedToday',
      public.daily_stat(
        'bus_saved_pass_searches_added'),
    'busSavedPassSearchesEdited',
      public.lifetime_stat(
        'bus_saved_pass_searches_edited'),
    'busSavedPassSearchesDeleted',
      public.lifetime_stat(
        'bus_saved_pass_searches_deleted'),
    'busSavedPassSearchViews',
      public.lifetime_stat(
        'bus_saved_pass_searches_views'),
    'busSavedPassSearchViewsToday',
      public.daily_stat(
        'bus_saved_pass_searches_views'));
end;
$$;
revoke all on function
  public.admin_bus_saved_pass_search_stats()
  from public, anon;
grant execute on function
  public.admin_bus_saved_pass_search_stats()
  to authenticated;

create or replace function
  public.clubs_saved_member_search_role_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_saved_member_searches_enabled()
    and public
      .clubs_saved_member_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'clubs_saved_member_searches_role_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.clubs_saved_member_search_role_filter_enabled()
  from public, anon, authenticated;

-- Clubs saved member searches read gains the
-- role filter toggle state (v667 SMALL);
-- otherwise the v666 read is unchanged.
create or replace function
  public.my_clubs_saved_member_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_member_searches_enabled();
  v_parent boolean :=
    public.clubs_saved_member_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_member_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_member_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'roleFilterEnabled', public
      .clubs_saved_member_search_role_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'role', s.role,
          'clubSlug', s.club_slug,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', p.username,
                  'clubSlug', m.club_slug,
                  'role', m.role)
                order by m.club_slug, p.username)
              from public.club_member_directory m
              join public.user_profiles p
                on p.id = m.user_id
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(ltrim(btrim(s.keyword), '@')),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw_user) k
              where m.visible
                and m.user_id <> v_me
                and p.username is not null
                and btrim(p.username) <> ''
                and (s.role = '' or m.role = s.role)
                and (s.club_slug = ''
                  or m.club_slug = s.club_slug)
                and not exists (
                  select 1 from public.user_blocks b
                  where (b.blocker_id = v_me
                         and b.blocked_id = m.user_id)
                     or (b.blocker_id = m.user_id
                         and b.blocked_id = v_me))
                and (
                  lower(p.username) like
                    '%' || k.kw_user || '%'
                  or lower(m.club_slug) like
                    '%' || k.kw
                    || '%'
                  or lower(replace(m.club_slug, '-', ' '))
                    like '%' || k.kw
                    || '%'
                  or lower(m.role) like
                    '%' || k.kw
                    || '%'
                  or lower(case m.role
                       when 'core' then 'Core team'
                       else m.role end) like
                    '%' || k.kw
                    || '%'
                  or lower(case m.club_slug
                       when 'e-cell' then 'E-Cell'
                       when 'tedx' then 'TEDx'
                       else replace(m.club_slug, '-',
                         ' ') end) like
                    '%' || k.kw
                    || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_member_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_member_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_member_searches(boolean)
  to authenticated;


-- Count a role-filter use; never which role.
create or replace function
  public.record_clubs_saved_member_search_role_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .clubs_saved_member_search_role_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_member_search_role_filter_uses');
  perform public.bump_daily_stat(
    'clubs_saved_member_search_role_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_saved_member_search_role_filter()
  from public, anon;
grant execute on function
  public.record_clubs_saved_member_search_role_filter()
  to authenticated;

create or replace function
  public.admin_clubs_saved_member_search_role_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedMemberSearchRoleFilterUses',
      public.lifetime_stat(
        'clubs_saved_member_search_role_filter_uses'),
    'clubsSavedMemberSearchRoleFilterUsesToday',
      public.daily_stat(
        'clubs_saved_member_search_role_filter_uses'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_member_search_role_filter_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_member_search_role_filter_stats()
  to authenticated;
