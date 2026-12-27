-- Clubs saved crew searches
-- (v714 BIG) + Laundry saved group-wash
-- search load filter (v714 SMALL).
-- Saved crew searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional club
-- scope from the central club list and
-- an optional role scope from the
-- central event crew roles); the line
-- naming only crews they created or are
-- a member of (event, club, date, time,
-- place, status and their own role
-- only; keyword matches event, club,
-- date, time, place, status or own
-- role; a chosen club/role restricts)
-- is worked out on open on the server
-- for the owner only. Join code, other
-- members, tasks and notes are never
-- matched on and never in the payload;
-- no aggregate counts. Nothing about a
-- match is stored and no alerts are
-- sent. Load filter: plain All plus
-- each load present in your own saved
-- group-wash searches (any-load only
-- under All), central order, composing
-- with the own-search text. Only a
-- count of uses is recorded, never
-- which load. Lifetime counters only
-- grow. Bounds mirror CLUBS.eventCrew
-- .savedSearches, .roles, CLUBS.items
-- and LAUNDRY.groupWash.savedSearches
-- .loadFilter, .loadTypes.

insert into public.site_settings (key, value) values
  ('clubs_saved_crew_searches_enabled',
    'true'),
  ('laundry_saved_group_wash_searches_load_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_crew_searches_added', 0),
  ('clubs_saved_crew_searches_edited', 0),
  ('clubs_saved_crew_searches_deleted', 0),
  ('clubs_saved_crew_searches_views', 0),
  ('laundry_saved_group_wash_search_load_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.clubs_saved_crew_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  club text not null default ''
    check (club in ('', 'astronomy', 'cipher',
      'cybros', 'e-cell', 'finlogue', 'phoenix',
      'qbit', 'tedx', 'aaveg', 'capriccio',
      'eminence', 'fundoo', 'imagination',
      'insignia', 'rendition', 'sankalp',
      'vignette', 'badminton', 'basketball',
      'carrom', 'chess', 'cricket', 'football',
      'kabaddi', 'lawn-tennis', 'squash',
      'table-tennis', 'volleyball', 'zenith')),
  role text not null default ''
    check (role in ('', 'Lead', 'Design', 'Tech',
      'Social media', 'Logistics', 'Sponsorship',
      'Photography', 'Volunteer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  clubs_saved_crew_searches_user_idx
  on public.clubs_saved_crew_searches
  (user_id, created_at desc);

alter table
  public.clubs_saved_crew_searches
  enable row level security;
revoke all on
  public.clubs_saved_crew_searches
  from public, anon;
revoke all on
  public.clubs_saved_crew_searches
  from authenticated;
grant select on
  public.clubs_saved_crew_searches
  to authenticated;
drop policy if exists
  "Own clubs saved crew searches only"
  on public.clubs_saved_crew_searches;
create policy
  "Own clubs saved crew searches only"
  on public.clubs_saved_crew_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'clubs_saved_crew_searches')
  then
    alter publication supabase_realtime add table
      public.clubs_saved_crew_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_crew_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'clubs_saved_crew_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_crew_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .clubs_saved_crew_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_event_crew_enabled();
$$;
revoke all on function
  public
    .clubs_saved_crew_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- crews you created or are a member of,
-- event, club, date, time, place,
-- status and your own role only. Join
-- code, other members, tasks and notes
-- are never matched on and never in
-- the payload. None while off or while
-- event crew is off.
create or replace function
  public.my_clubs_saved_crew_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .clubs_saved_crew_searches_enabled();
  v_parent boolean := public
    .clubs_saved_crew_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_crew_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_crew_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'club', s.club,
          'role', s.role,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', t.title,
                  'club', t.club_slug,
                  'date', to_char(t.event_date,
                    'YYYY-MM-DD'),
                  'time', case
                    when t.event_time is null
                      then '' else to_char(
                        t.event_time, 'HH24:MI') end,
                  'place', coalesce(t.place, ''),
                  'status', st.status,
                  'role', coalesce(mine.role, ''),
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.event_date,
                  t.event_time nulls last, t.id)
              from public.club_event_crews t
              join public.club_event_crew_members mine
                on mine.crew_id = t.id
                and mine.user_id = v_me
              cross join lateral (select case
                when t.cancelled_at is not null
                  then 'cancelled'
                when ((t.event_date + coalesce(
                        t.event_time, time '23:59'))
                      at time zone 'Asia/Kolkata')
                    < now() then 'past'
                else 'upcoming' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.club = ''
                  or t.club_slug = s.club)
                and (s.role = ''
                  or mine.role = s.role)
                and (lower(t.title) like
                      '%' || k.kw || '%'
                  or lower(t.club_slug) like
                      '%' || k.kw || '%'
                  or lower(replace(t.club_slug,
                        '-', ' ')) like
                      '%' || k.kw || '%'
                  or to_char(t.event_date,
                        'YYYY-MM-DD') like
                      '%' || k.kw || '%'
                  or coalesce(to_char(t.event_time,
                        'HH24:MI'), '') like
                      '%' || k.kw || '%'
                  or lower(coalesce(t.place, ''))
                      like '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'
                  or lower(coalesce(mine.role, ''))
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_crew_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_crew_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_crew_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Club is a central club slug (or empty
-- for any club); role is a central crew
-- role (or empty for any role).
create or replace function
  public.save_clubs_saved_crew_search(
    p_id uuid,
    p_keyword text,
    p_club text,
    p_role text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_club text := btrim(coalesce(p_club, ''));
  v_role text := btrim(coalesce(p_role, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .clubs_saved_crew_searches_enabled()
      or not public
        .clubs_saved_crew_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_club not in ('', 'astronomy', 'cipher',
        'cybros', 'e-cell', 'finlogue', 'phoenix',
        'qbit', 'tedx', 'aaveg', 'capriccio',
        'eminence', 'fundoo', 'imagination',
        'insignia', 'rendition', 'sankalp',
        'vignette', 'badminton', 'basketball',
        'carrom', 'chess', 'cricket', 'football',
        'kabaddi', 'lawn-tennis', 'squash',
        'table-tennis', 'volleyball', 'zenith')
      or v_role not in ('', 'Lead', 'Design',
        'Tech', 'Social media', 'Logistics',
        'Sponsorship', 'Photography',
        'Volunteer') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.clubs_saved_crew_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.clubs_saved_crew_searches (
        user_id, keyword, club, role)
    values (v_me, v_keyword, v_club, v_role)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_crew_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_crew_searches_added');
  else
    update public.clubs_saved_crew_searches
    set keyword = v_keyword,
        club = v_club,
        role = v_role,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_crew_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_crew_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_clubs_saved_crew_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_clubs_saved_crew_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_clubs_saved_crew_search(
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
    public.clubs_saved_crew_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_crew_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_crew_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_crew_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_crew_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_crew_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedCrewSearchesNow',
      (select count(*)
        from public.clubs_saved_crew_searches),
    'clubsSavedCrewSearchPeopleNow',
      (select count(distinct user_id)
        from public.clubs_saved_crew_searches),
    'clubsSavedCrewSearchesAdded',
      public.lifetime_stat(
        'clubs_saved_crew_searches_added'),
    'clubsSavedCrewSearchesAddedToday',
      public.daily_stat(
        'clubs_saved_crew_searches_added'),
    'clubsSavedCrewSearchesEdited',
      public.lifetime_stat(
        'clubs_saved_crew_searches_edited'),
    'clubsSavedCrewSearchesDeleted',
      public.lifetime_stat(
        'clubs_saved_crew_searches_deleted'),
    'clubsSavedCrewSearchViews',
      public.lifetime_stat(
        'clubs_saved_crew_searches_views'),
    'clubsSavedCrewSearchViewsToday',
      public.daily_stat(
        'clubs_saved_crew_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_crew_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_crew_search_stats()
  to authenticated;

create or replace function
  public
    .laundry_saved_group_wash_search_load_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .laundry_saved_group_wash_searches_enabled()
    and public
      .laundry_saved_group_wash_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'laundry_saved_group_wash_searches_load_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .laundry_saved_group_wash_search_load_filter_enabled()
  from public, anon, authenticated;

-- Saved group-wash searches read gains
-- the load filter toggle state (v714
-- SMALL); otherwise the v713 read is
-- unchanged. Code, other members,
-- tokens and notes stay out.
create or replace function
  public.my_laundry_saved_group_wash_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .laundry_saved_group_wash_searches_enabled();
  v_parent boolean := public
    .laundry_saved_group_wash_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'laundry_saved_group_wash_searches_views');
    perform public.bump_daily_stat(
      'laundry_saved_group_wash_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'loadFilterEnabled', public
      .laundry_saved_group_wash_search_load_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'date', to_char(p.plan_date,
                    'YYYY-MM-DD'),
                  'time', to_char(p.plan_time,
                    'HH24:MI'),
                  'username',
                    coalesce(cp.username, ''),
                  'status', st.status,
                  'load', coalesce(mine.load_type, ''),
                  'isOwn', p.created_by = v_me)
                order by (p.created_by = v_me) desc,
                  p.plan_date, p.plan_time, p.id)
              from public.laundry_group_wash_plans p
              join public.laundry_group_wash_members mine
                on mine.plan_id = p.id
                and mine.user_id = v_me
              join public.user_profiles cp
                on cp.id = p.created_by
              cross join lateral (select case
                when p.cancelled_at is not null
                  then 'cancelled'
                when ((p.plan_date + p.plan_time)
                      at time zone 'Asia/Kolkata')
                    < now() then 'past'
                else 'upcoming' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.scope = ''
                  or mine.load_type = s.scope)
                and (to_char(p.plan_date, 'YYYY-MM-DD')
                      like '%' || k.kw || '%'
                  or to_char(p.plan_time, 'HH24:MI')
                      like '%' || k.kw || '%'
                  or lower(coalesce(cp.username, ''))
                      like '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'
                  or lower(coalesce(mine.load_type, ''))
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.laundry_saved_group_wash_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_saved_group_wash_searches(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_saved_group_wash_searches(boolean)
  to authenticated;


create or replace function
  public
    .record_laundry_saved_group_wash_search_load_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .laundry_saved_group_wash_search_load_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_group_wash_search_load_filter_uses');
  perform public.bump_daily_stat(
    'laundry_saved_group_wash_search_load_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_laundry_saved_group_wash_search_load_filter()
  from public, anon;
grant execute on function
  public
    .record_laundry_saved_group_wash_search_load_filter()
  to authenticated;

-- Count-only stats; never any load detail.
create or replace function
  public
    .admin_laundry_saved_group_wash_search_load_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedGroupWashSearchLoadFilterUses',
      public.lifetime_stat(
        'laundry_saved_group_wash_search_load_filter_uses'),
    'laundrySavedGroupWashSearchLoadFilterUsesToday',
      public.daily_stat(
        'laundry_saved_group_wash_search_load_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_laundry_saved_group_wash_search_load_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_laundry_saved_group_wash_search_load_filter_stats()
  to authenticated;
