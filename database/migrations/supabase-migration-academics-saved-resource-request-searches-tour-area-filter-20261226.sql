-- Academics saved resource-request
-- searches (v694 BIG) + People saved
-- tour search area filter (v694 SMALL).
-- Saved resource-request searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional category and/or status from
-- the central resource request lists);
-- the line naming their own resource
-- requests only (topic, subject,
-- category and status exactly as the
-- board shows them to the requester;
-- keyword matches topic, subject,
-- category or status; a chosen
-- category or status restricts) is
-- worked out on open on the server for
-- requests they posted only. Offers,
-- links and private notes are never in
-- the payload. Nothing about a match
-- is stored and no alerts are sent.
-- Area filter: plain All plus each
-- central area present in your own
-- saved tour searches (any-area
-- searches only under All), central
-- area order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which area.
-- Lifetime counters only grow. Bounds
-- mirror ACADEMICS.resourceRequests,
-- ACADEMICS.resourceRequests
-- .savedSearches, PEOPLE.tourBuddies
-- .savedSearches and PEOPLE
-- .tourBuddies.savedSearches
-- .areaFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_resource_request_searches_enabled',
    'true'),
  ('people_saved_tour_searches_area_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_resource_request_searches_added', 0),
  ('academics_saved_resource_request_searches_edited', 0),
  ('academics_saved_resource_request_searches_deleted', 0),
  ('academics_saved_resource_request_searches_views', 0),
  ('people_saved_tour_search_area_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_resource_request_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'Notes', 'Slides',
      'Video', 'Practice questions', 'Past papers',
      'Book or chapter', 'Code or lab help',
      'Other')),
  status text not null default ''
    check (status in ('', 'open', 'fulfilled',
      'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_resource_request_searches_user_idx
  on public.academics_saved_resource_request_searches
  (user_id, created_at desc);

alter table
  public.academics_saved_resource_request_searches
  enable row level security;
revoke all on
  public.academics_saved_resource_request_searches
  from public, anon;
revoke all on
  public.academics_saved_resource_request_searches
  from authenticated;
grant select on
  public.academics_saved_resource_request_searches
  to authenticated;
drop policy if exists
  "Own academics saved resource request searches only"
  on public.academics_saved_resource_request_searches;
create policy
  "Own academics saved resource request searches only"
  on public.academics_saved_resource_request_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_resource_request_searches')
  then
    alter publication supabase_realtime add table
      public.academics_saved_resource_request_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_resource_request_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_resource_request_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_resource_request_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_saved_resource_request_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_resource_requests_enabled();
$$;
revoke all on function
  public.academics_saved_resource_request_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- resource requests only, exactly as the
-- board shows them to you: topic,
-- subject, category and status. Offers,
-- links and private notes are never in
-- the payload. None while off or while
-- resource requests are off.
create or replace function
  public.my_academics_saved_resource_request_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_resource_request_searches_enabled();
  v_parent boolean := public
    .academics_saved_resource_request_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_resource_request_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_resource_request_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'topic', r.topic,
                  'subject', r.subject,
                  'category', r.category,
                  'status', r.status)
                order by r.created_at desc, r.id)
              from public.academics_resource_requests r
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where r.requester_id = v_me
                and (s.category = ''
                  or r.category = s.category)
                and (s.status = ''
                  or r.status = s.status)
                and (lower(r.topic) like
                      '%' || k.kw || '%'
                  or lower(r.subject) like
                      '%' || k.kw || '%'
                  or lower(r.category) like
                      '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'
                  or lower(case r.status
                       when 'open' then 'Open'
                       when 'fulfilled'
                         then 'Fulfilled'
                       when 'closed' then 'Closed'
                       else r.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_resource_request_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_resource_request_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_resource_request_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Category and status are central
-- resource request values (or empty
-- for any).
create or replace function
  public.save_academics_saved_resource_request_search(
    p_id uuid,
    p_keyword text,
    p_category text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_resource_request_searches_enabled()
      or not public
        .academics_saved_resource_request_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'Notes', 'Slides',
        'Video', 'Practice questions', 'Past papers',
        'Book or chapter', 'Code or lab help',
        'Other')
      or v_status not in ('', 'open', 'fulfilled',
        'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_resource_request_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.academics_saved_resource_request_searches (
        user_id, keyword, category, status)
    values (v_me, v_keyword, v_category, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_resource_request_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_resource_request_searches_added');
  else
    update public.academics_saved_resource_request_searches
    set keyword = v_keyword,
        category = v_category,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_resource_request_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_resource_request_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_resource_request_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_resource_request_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_resource_request_search(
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
    public.academics_saved_resource_request_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_resource_request_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_resource_request_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_resource_request_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_resource_request_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_resource_request_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedResourceRequestSearchesNow',
      (select count(*)
        from public.academics_saved_resource_request_searches),
    'academicsSavedResourceRequestSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_resource_request_searches),
    'academicsSavedResourceRequestSearchesAdded',
      public.lifetime_stat(
        'academics_saved_resource_request_searches_added'),
    'academicsSavedResourceRequestSearchesAddedToday',
      public.daily_stat(
        'academics_saved_resource_request_searches_added'),
    'academicsSavedResourceRequestSearchesEdited',
      public.lifetime_stat(
        'academics_saved_resource_request_searches_edited'),
    'academicsSavedResourceRequestSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_resource_request_searches_deleted'),
    'academicsSavedResourceRequestSearchViews',
      public.lifetime_stat(
        'academics_saved_resource_request_searches_views'),
    'academicsSavedResourceRequestSearchViewsToday',
      public.daily_stat(
        'academics_saved_resource_request_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_resource_request_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_resource_request_search_stats()
  to authenticated;

create or replace function
  public.people_saved_tour_search_area_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_saved_tour_searches_enabled()
    and public.people_saved_tour_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_saved_tour_searches_area_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_saved_tour_search_area_filter_enabled()
  from public, anon, authenticated;

-- People saved tour searches read gains
-- the area filter toggle state (v694
-- SMALL); otherwise the v693 read is
-- unchanged.
create or replace function
  public.my_people_saved_tour_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_tour_searches_enabled();
  v_parent boolean := public
    .people_saved_tour_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_tour_searches_views');
    perform public.bump_daily_stat(
      'people_saved_tour_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'areaFilterEnabled', public
      .people_saved_tour_search_area_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'area', s.area,
          'language', s.language,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', coalesce(p.username, ''),
                  'areas', to_jsonb(g.areas),
                  'languages', g.languages,
                  'availability', g.availability)
                order by p.username, g.guide_id)
              from public.people_tour_guides g
              join public.user_profiles p
                on p.id = g.guide_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(btrim(s.language)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as lang) k
              where g.active
                and g.guide_id <> v_me
                and not exists (select 1
                  from public.user_blocks b
                  where (b.blocker_id = v_me
                         and b.blocked_id = g.guide_id)
                     or (b.blocker_id = g.guide_id
                         and b.blocked_id = v_me))
                and (s.area = ''
                  or s.area = any (g.areas))
                and (s.language = ''
                  or lower(g.languages) like
                    '%' || k.lang || '%')
                and (lower(coalesce(p.username, ''))
                      like '%' || k.kw || '%'
                  or lower(g.languages) like
                      '%' || k.kw || '%'
                  or exists (select 1
                      from unnest(g.areas) a
                      where lower(a) like
                        '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_tour_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_tour_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_tour_searches(boolean)
  to authenticated;

-- Count an area-filter use; never
-- which area.
create or replace function
  public.record_people_saved_tour_search_area_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_saved_tour_search_area_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_tour_search_area_filter_uses');
  perform public.bump_daily_stat(
    'people_saved_tour_search_area_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_saved_tour_search_area_filter()
  from public, anon;
grant execute on function
  public.record_people_saved_tour_search_area_filter()
  to authenticated;

create or replace function
  public.admin_people_saved_tour_search_area_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedTourSearchAreaFilterUses',
      public.lifetime_stat(
        'people_saved_tour_search_area_filter_uses'),
    'peopleSavedTourSearchAreaFilterUsesToday',
      public.daily_stat(
        'people_saved_tour_search_area_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_saved_tour_search_area_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_tour_search_area_filter_stats()
  to authenticated;
