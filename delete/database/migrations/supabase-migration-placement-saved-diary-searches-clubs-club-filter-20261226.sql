-- Placements saved diary searches
-- (v728 BIG) + Clubs saved diary
-- search club filter (v728 SMALL).
-- Saved diary searches: a signed-in
-- person keeps their own searches
-- only (a keyword plus an optional
-- central stage); the line naming
-- only their own application diary
-- entries (company, date and stage
-- only; keyword matches company,
-- stage, note or next step, and note
-- and next step are never in the
-- payload) is worked out on open on
-- the server for the owner only. No
-- aggregate counts, nothing about a
-- match is stored and no alerts are
-- sent. Club filter: plain All plus
-- each club present in your own saved
-- diary searches (any-club only under
-- All), central order, composing with
-- the own-search text. Only a count
-- of uses is recorded, never which
-- club. Lifetime counters only grow.
-- Bounds mirror PLACEMENTS
-- .savedDiarySearches, PLACEMENTS
-- .applicationDiary.stages and CLUBS
-- .savedDiarySearches.clubFilter.

insert into public.site_settings (key, value) values
  ('placements_saved_diary_searches_enabled',
    'true'),
  ('clubs_saved_diary_searches_club_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_saved_diary_searches_added', 0),
  ('placement_saved_diary_searches_edited', 0),
  ('placement_saved_diary_searches_deleted', 0),
  ('placement_saved_diary_searches_views', 0),
  ('clubs_saved_diary_search_club_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_saved_diary_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  stage text not null default ''
    check (stage in ('', 'Applied',
      'Test', 'Interview', 'Offer',
      'Rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_saved_diary_searches_user_idx
  on public.placement_saved_diary_searches
  (user_id, created_at desc);

alter table
  public.placement_saved_diary_searches
  enable row level security;
revoke all on
  public.placement_saved_diary_searches
  from public, anon;
revoke all on
  public.placement_saved_diary_searches
  from authenticated;
grant select on
  public.placement_saved_diary_searches
  to authenticated;
drop policy if exists
  "Own placement saved diary searches only"
  on public.placement_saved_diary_searches;
create policy
  "Own placement saved diary searches only"
  on public.placement_saved_diary_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_saved_diary_searches')
  then
    alter publication supabase_realtime add table
      public.placement_saved_diary_searches;
  end if;
end $$;

create or replace function
  public.placements_saved_diary_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'placements_saved_diary_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placements_saved_diary_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.placement_saved_diary_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_application_diary_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placement_saved_diary_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- your own application diary
-- entries, company, date and stage
-- only; note and next step are
-- matched on but never in the
-- payload. None while off or while
-- the application diary is off.
create or replace function
  public.my_placement_saved_diary_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placements_saved_diary_searches_enabled();
  v_parent boolean := public
    .placement_saved_diary_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_diary_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_diary_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'stage', s.stage,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'company', e.company,
                  'date', to_char(e.entry_date,
                    'YYYY-MM-DD'),
                  'stage', e.stage)
                order by e.entry_date desc,
                  e.created_at desc, e.id)
              from public.placement_application_diary e
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where e.user_id = v_me
                and (s.stage = ''
                  or e.stage = s.stage)
                and (lower(e.company) like
                      '%' || k.kw || '%'
                  or lower(e.stage) like
                      '%' || k.kw || '%'
                  or lower(coalesce(e.note, ''))
                      like '%' || k.kw || '%'
                  or lower(coalesce(e.next_step, ''))
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_diary_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_diary_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_diary_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Stage is a central stage (or empty
-- for any stage).
create or replace function
  public.save_placement_saved_diary_search(
    p_id uuid,
    p_keyword text,
    p_stage text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_stage text := btrim(coalesce(p_stage, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.placements_saved_diary_searches_enabled()
      or not public
        .placement_saved_diary_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_stage not in ('', 'Applied',
        'Test', 'Interview', 'Offer',
        'Rejected') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.placement_saved_diary_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.placement_saved_diary_searches (
        user_id, keyword, stage)
    values (v_me, v_keyword, v_stage)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_saved_diary_searches_added');
    perform public.bump_daily_stat(
      'placement_saved_diary_searches_added');
  else
    update public.placement_saved_diary_searches
    set keyword = v_keyword,
        stage = v_stage,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'placement_saved_diary_searches_edited');
    perform public.bump_daily_stat(
      'placement_saved_diary_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_saved_diary_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_placement_saved_diary_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_placement_saved_diary_search(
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
    public.placement_saved_diary_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_diary_searches_deleted');
  perform public.bump_daily_stat(
    'placement_saved_diary_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_saved_diary_search(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_saved_diary_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_placement_saved_diary_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedDiarySearchesNow',
      (select count(*)
        from public.placement_saved_diary_searches),
    'placementSavedDiarySearchPeopleNow',
      (select count(distinct user_id)
        from public.placement_saved_diary_searches),
    'placementSavedDiarySearchesAdded',
      public.lifetime_stat(
        'placement_saved_diary_searches_added'),
    'placementSavedDiarySearchesAddedToday',
      public.daily_stat(
        'placement_saved_diary_searches_added'),
    'placementSavedDiarySearchesEdited',
      public.lifetime_stat(
        'placement_saved_diary_searches_edited'),
    'placementSavedDiarySearchesDeleted',
      public.lifetime_stat(
        'placement_saved_diary_searches_deleted'),
    'placementSavedDiarySearchViews',
      public.lifetime_stat(
        'placement_saved_diary_searches_views'),
    'placementSavedDiarySearchViewsToday',
      public.daily_stat(
        'placement_saved_diary_searches_views'));
end;
$$;
revoke all on function
  public.admin_placement_saved_diary_search_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_diary_search_stats()
  to authenticated;

create or replace function
  public
    .clubs_saved_diary_searches_club_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .clubs_saved_diary_searches_enabled()
    and public
      .clubs_saved_diary_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'clubs_saved_diary_searches_club_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .clubs_saved_diary_searches_club_filter_enabled()
  from public, anon, authenticated;

-- Saved diary searches read gains
-- the club filter toggle state (v728
-- SMALL); otherwise the v727 read is
-- unchanged.
create or replace function
  public.my_clubs_saved_diary_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .clubs_saved_diary_searches_enabled();
  v_parent boolean := public
    .clubs_saved_diary_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_diary_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_diary_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'clubFilterEnabled', public
      .clubs_saved_diary_searches_club_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'clubSlug', s.club_slug,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'clubSlug', e.club_slug,
                  'date', to_char(e.entry_date,
                    'YYYY-MM-DD'),
                  'role', e.role)
                order by e.entry_date desc,
                  e.created_at desc, e.id)
              from public.club_diary_entries e
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where e.user_id = v_me
                and (s.club_slug = ''
                  or e.club_slug = s.club_slug)
                and (lower(e.note) like
                      '%' || k.kw || '%'
                  or lower(coalesce(e.role, ''))
                      like '%' || k.kw || '%'
                  or replace(e.club_slug, '-', ' ')
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_diary_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_diary_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_diary_searches(boolean)
  to authenticated;


create or replace function
  public
    .record_clubs_saved_diary_search_club_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .clubs_saved_diary_searches_club_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_diary_search_club_filter_uses');
  perform public.bump_daily_stat(
    'clubs_saved_diary_search_club_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_clubs_saved_diary_search_club_filter()
  from public, anon;
grant execute on function
  public
    .record_clubs_saved_diary_search_club_filter()
  to authenticated;

-- Count-only stats; never any club detail.
create or replace function
  public
    .admin_clubs_saved_diary_search_club_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedDiarySearchClubFilterUses',
      public.lifetime_stat(
        'clubs_saved_diary_search_club_filter_uses'),
    'clubsSavedDiarySearchClubFilterUsesToday',
      public.daily_stat(
        'clubs_saved_diary_search_club_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_clubs_saved_diary_search_club_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_clubs_saved_diary_search_club_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
