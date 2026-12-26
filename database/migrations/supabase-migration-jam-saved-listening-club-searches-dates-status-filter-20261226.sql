-- Jam saved listening-club searches
-- (v718 BIG) + Dates saved group-plan
-- search status filter (v718 SMALL).
-- Saved listening-club searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central listening club status
-- wording Open/Closed); the line
-- naming only listening clubs they
-- created or are a member of (name
-- and status only; keyword matches
-- name or status; a chosen status
-- restricts) is worked out on open
-- on the server for the owner only.
-- Club code, other members, playlist,
-- goal, logs and notes are never
-- matched on and never in the
-- payload; no aggregate counts.
-- Nothing about a match is stored and
-- no alerts are sent. Status filter:
-- plain All plus each status present
-- in your own saved group-plan
-- searches (any-status only under
-- All), central order, composing with
-- the own-search text. Only a count
-- of uses is recorded, never which
-- status. Lifetime counters only
-- grow. Bounds mirror
-- LISTENING.savedListeningClubSearches,
-- LISTENING.club.statusLabels and
-- DATES.savedGroupPlanSearches
-- .statusFilter.

insert into public.site_settings (key, value) values
  ('jam_saved_listening_club_searches_enabled',
    'true'),
  ('dates_saved_group_plan_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_saved_listening_club_searches_added', 0),
  ('jam_saved_listening_club_searches_edited', 0),
  ('jam_saved_listening_club_searches_deleted', 0),
  ('jam_saved_listening_club_searches_views', 0),
  ('dates_saved_group_plan_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.jam_saved_listening_club_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  jam_saved_listening_club_searches_user_idx
  on public.jam_saved_listening_club_searches
  (user_id, created_at desc);

alter table
  public.jam_saved_listening_club_searches
  enable row level security;
revoke all on
  public.jam_saved_listening_club_searches
  from public, anon;
revoke all on
  public.jam_saved_listening_club_searches
  from authenticated;
grant select on
  public.jam_saved_listening_club_searches
  to authenticated;
drop policy if exists
  "Own jam saved listening club searches only"
  on public.jam_saved_listening_club_searches;
create policy
  "Own jam saved listening club searches only"
  on public.jam_saved_listening_club_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'jam_saved_listening_club_searches')
  then
    alter publication supabase_realtime add table
      public.jam_saved_listening_club_searches;
  end if;
end $$;

create or replace function
  public.jam_saved_listening_club_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'jam_saved_listening_club_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.jam_saved_listening_club_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .jam_saved_listening_club_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_listening_club_enabled();
$$;
revoke all on function
  public
    .jam_saved_listening_club_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- listening clubs you created or are
-- a member of, name and status only.
-- Club code, other members, playlist,
-- goal, logs and notes are never
-- matched on and never in the payload.
-- None while off or while listening
-- club is off. Status: closed, else
-- open, as my_jam_listening_clubs.
create or replace function
  public.my_jam_saved_listening_club_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .jam_saved_listening_club_searches_enabled();
  v_parent boolean := public
    .jam_saved_listening_club_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'jam_saved_listening_club_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_listening_club_searches_views');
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
                  'name', t.name,
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.created_at, t.id)
              from public.jam_listening_clubs t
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
                    from public
                      .jam_listening_club_members mine
                    where mine.club_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.name) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_listening_club_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_listening_club_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_listening_club_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central listening club
-- status (or empty for any status).
create or replace function
  public.save_jam_saved_listening_club_search(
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
        .jam_saved_listening_club_searches_enabled()
      or not public
        .jam_saved_listening_club_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'open', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.jam_saved_listening_club_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.jam_saved_listening_club_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'jam_saved_listening_club_searches_added');
    perform public.bump_daily_stat(
      'jam_saved_listening_club_searches_added');
  else
    update public.jam_saved_listening_club_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'jam_saved_listening_club_searches_edited');
    perform public.bump_daily_stat(
      'jam_saved_listening_club_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_jam_saved_listening_club_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_jam_saved_listening_club_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_jam_saved_listening_club_search(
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
    public.jam_saved_listening_club_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_listening_club_searches_deleted');
  perform public.bump_daily_stat(
    'jam_saved_listening_club_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_jam_saved_listening_club_search(uuid)
  from public, anon;
grant execute on function
  public.delete_jam_saved_listening_club_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_jam_saved_listening_club_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedListeningClubSearchesNow',
      (select count(*)
        from public.jam_saved_listening_club_searches),
    'jamSavedListeningClubSearchPeopleNow',
      (select count(distinct user_id)
        from public.jam_saved_listening_club_searches),
    'jamSavedListeningClubSearchesAdded',
      public.lifetime_stat(
        'jam_saved_listening_club_searches_added'),
    'jamSavedListeningClubSearchesAddedToday',
      public.daily_stat(
        'jam_saved_listening_club_searches_added'),
    'jamSavedListeningClubSearchesEdited',
      public.lifetime_stat(
        'jam_saved_listening_club_searches_edited'),
    'jamSavedListeningClubSearchesDeleted',
      public.lifetime_stat(
        'jam_saved_listening_club_searches_deleted'),
    'jamSavedListeningClubSearchViews',
      public.lifetime_stat(
        'jam_saved_listening_club_searches_views'),
    'jamSavedListeningClubSearchViewsToday',
      public.daily_stat(
        'jam_saved_listening_club_searches_views'));
end;
$$;
revoke all on function
  public.admin_jam_saved_listening_club_search_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_listening_club_search_stats()
  to authenticated;

create or replace function
  public
    .dates_saved_group_plan_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .dates_saved_group_plan_searches_enabled()
    and public
      .dates_saved_group_plan_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'dates_saved_group_plan_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .dates_saved_group_plan_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved group-plan searches read gains
-- the status filter toggle state (v718
-- SMALL); otherwise the v717 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only group plans you
-- created or are a member of, title,
-- date and status only. Plan code,
-- other members, checklist and notes
-- are never matched on and never in
-- the payload. None while off or while
-- group plan is off.
create or replace function
  public.my_dates_saved_group_plan_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .dates_saved_group_plan_searches_enabled();
  v_parent boolean := public
    .dates_saved_group_plan_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'dates_saved_group_plan_searches_views');
    perform public.bump_daily_stat(
      'dates_saved_group_plan_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .dates_saved_group_plan_search_status_filter_enabled(),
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
                  'date', to_char(t.plan_date,
                    'YYYY-MM-DD'),
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.plan_date, t.created_at, t.id)
              from public.dates_group_plans t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                when public.dates_group_plan_open(t.id)
                  then 'open'
                else 'past' end as status) st
              cross join lateral (select case st.status
                when 'past' then 'date passed'
                else st.status end as label) lb
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .dates_group_plan_members mine
                    where mine.plan_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (lower(t.title) like
                      '%' || k.kw || '%'
                  or to_char(t.plan_date,
                        'YYYY-MM-DD') like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'
                  or lb.label like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.dates_saved_group_plan_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_dates_saved_group_plan_searches(boolean)
  from public, anon;
grant execute on function
  public.my_dates_saved_group_plan_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_dates_saved_group_plan_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .dates_saved_group_plan_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_group_plan_search_status_filter_uses');
  perform public.bump_daily_stat(
    'dates_saved_group_plan_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_dates_saved_group_plan_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_dates_saved_group_plan_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_dates_saved_group_plan_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedGroupPlanSearchStatusFilterUses',
      public.lifetime_stat(
        'dates_saved_group_plan_search_status_filter_uses'),
    'datesSavedGroupPlanSearchStatusFilterUsesToday',
      public.daily_stat(
        'dates_saved_group_plan_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_dates_saved_group_plan_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_dates_saved_group_plan_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
