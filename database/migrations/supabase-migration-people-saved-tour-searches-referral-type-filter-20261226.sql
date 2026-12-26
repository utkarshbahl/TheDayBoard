-- People saved tour searches (v693 BIG) +
-- Placements saved referral search type
-- filter (v693 SMALL).
-- Saved tour searches: a signed-in person
-- keeps their own searches only (a keyword
-- plus an optional area from the central
-- tour areas and/or a language from the
-- central language list); the line naming
-- visible tour guides only (@username,
-- areas, languages and availability exactly
-- as the tour panel shows them; keyword
-- matches @username, area or language; a
-- chosen area or language restricts) is
-- worked out on open on the server reusing
-- tour visibility exactly: active opt-in
-- guides, blocked both ways and self
-- excluded. Guide notes and private notes
-- are never in the payload. Nothing about
-- a match is stored and no alerts are sent.
-- Type filter: plain All plus each central
-- referral type present in your own saved
-- referral searches (any-type searches only
-- under All), central type order, composing
-- with the own-search text. Only a count of
-- uses is recorded, never which type.
-- Lifetime counters only grow. Bounds
-- mirror PEOPLE.tourBuddies,
-- PEOPLE.tourBuddies.savedSearches,
-- PEOPLE.languageExchange.languages,
-- PLACEMENTS.referralRequests and
-- PLACEMENTS.referralRequests.savedSearches
-- .typeFilter.

insert into public.site_settings (key, value) values
  ('people_saved_tour_searches_enabled', 'true'),
  ('placements_saved_referral_searches_type_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_saved_tour_searches_added', 0),
  ('people_saved_tour_searches_edited', 0),
  ('people_saved_tour_searches_deleted', 0),
  ('people_saved_tour_searches_views', 0),
  ('placement_saved_referral_search_type_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_saved_tour_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  area text not null default ''
    check (area in ('', 'Hostels',
      'Library and labs', 'Food spots',
      'Clubs and societies', 'Sports',
      'Classes and departments',
      'Getting around', 'Quiet corners',
      'Other')),
  language text not null default ''
    check (language in ('', 'English', 'Hindi',
      'Punjabi', 'Bengali', 'Tamil', 'Telugu',
      'Malayalam', 'Kannada', 'Marathi',
      'Gujarati', 'Urdu', 'Sanskrit', 'Assamese',
      'Odia', 'Nepali', 'French', 'German',
      'Spanish', 'Portuguese', 'Italian',
      'Japanese', 'Korean', 'Mandarin', 'Arabic',
      'Russian')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_saved_tour_searches_user_idx
  on public.people_saved_tour_searches
  (user_id, created_at desc);

alter table public.people_saved_tour_searches
  enable row level security;
revoke all on public.people_saved_tour_searches
  from public, anon;
revoke all on public.people_saved_tour_searches
  from authenticated;
grant select on public.people_saved_tour_searches
  to authenticated;
drop policy if exists
  "Own people saved tour searches only"
  on public.people_saved_tour_searches;
create policy
  "Own people saved tour searches only"
  on public.people_saved_tour_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_saved_tour_searches')
  then
    alter publication supabase_realtime add table
      public.people_saved_tour_searches;
  end if;
end $$;

create or replace function
  public.people_saved_tour_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_saved_tour_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_saved_tour_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_saved_tour_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_tour_buddies_enabled();
$$;
revoke all on function
  public.people_saved_tour_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are visible
-- tour guides only, exactly as the tour
-- panel shows them: @username, areas,
-- languages and availability. Active
-- opt-in guides only, blocked both ways
-- and self excluded; guide notes and
-- private notes are never in the payload.
-- None while off or while tour buddies
-- are off.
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

-- Add or edit your own saved search.
-- Area and language are central values
-- (or empty for any).
create or replace function
  public.save_people_saved_tour_search(
    p_id uuid,
    p_keyword text,
    p_area text,
    p_language text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_area text := btrim(coalesce(p_area, ''));
  v_language text := btrim(coalesce(p_language, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_saved_tour_searches_enabled()
      or not public
        .people_saved_tour_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_area not in ('', 'Hostels',
        'Library and labs', 'Food spots',
        'Clubs and societies', 'Sports',
        'Classes and departments',
        'Getting around', 'Quiet corners',
        'Other')
      or v_language not in ('', 'English', 'Hindi',
        'Punjabi', 'Bengali', 'Tamil', 'Telugu',
        'Malayalam', 'Kannada', 'Marathi',
        'Gujarati', 'Urdu', 'Sanskrit', 'Assamese',
        'Odia', 'Nepali', 'French', 'German',
        'Spanish', 'Portuguese', 'Italian',
        'Japanese', 'Korean', 'Mandarin', 'Arabic',
        'Russian') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_saved_tour_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.people_saved_tour_searches (
        user_id, keyword, area, language)
    values (v_me, v_keyword, v_area, v_language)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_saved_tour_searches_added');
    perform public.bump_daily_stat(
      'people_saved_tour_searches_added');
  else
    update public.people_saved_tour_searches
    set keyword = v_keyword,
        area = v_area,
        language = v_language,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_saved_tour_searches_edited');
    perform public.bump_daily_stat(
      'people_saved_tour_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_saved_tour_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_people_saved_tour_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_saved_tour_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_saved_tour_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_tour_searches_deleted');
  perform public.bump_daily_stat(
    'people_saved_tour_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_saved_tour_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_saved_tour_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_saved_tour_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedTourSearchesNow',
      (select count(*)
        from public.people_saved_tour_searches),
    'peopleSavedTourSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_saved_tour_searches),
    'peopleSavedTourSearchesAdded',
      public.lifetime_stat(
        'people_saved_tour_searches_added'),
    'peopleSavedTourSearchesAddedToday',
      public.daily_stat(
        'people_saved_tour_searches_added'),
    'peopleSavedTourSearchesEdited',
      public.lifetime_stat(
        'people_saved_tour_searches_edited'),
    'peopleSavedTourSearchesDeleted',
      public.lifetime_stat(
        'people_saved_tour_searches_deleted'),
    'peopleSavedTourSearchViews',
      public.lifetime_stat(
        'people_saved_tour_searches_views'),
    'peopleSavedTourSearchViewsToday',
      public.daily_stat(
        'people_saved_tour_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_saved_tour_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_tour_search_stats()
  to authenticated;

create or replace function
  public.placement_saved_referral_search_type_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .placement_saved_referral_searches_enabled()
    and public
      .placement_saved_referral_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_referral_searches_type_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placement_saved_referral_search_type_filter_enabled()
  from public, anon, authenticated;

-- Saved referral searches read gains the
-- type filter toggle state (v693 SMALL);
-- otherwise the v692 read is unchanged.
create or replace function
  public.my_placement_saved_referral_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placement_saved_referral_searches_enabled();
  v_parent boolean := public
    .placement_saved_referral_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_referral_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_referral_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'typeFilterEnabled', public
      .placement_saved_referral_search_type_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'type', s.job_type,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'company', r.company,
                  'role', r.role,
                  'type', r.job_type,
                  'status', r.status,
                  'deadline', r.deadline,
                  'expired', r.status = 'open'
                    and r.deadline < (now() at time zone
                      'Asia/Kolkata')::date)
                order by r.deadline desc,
                  r.created_at desc, r.id)
              from public.placement_referral_requests r
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where r.requester_id = v_me
                and (s.job_type = ''
                  or r.job_type = s.job_type)
                and (s.status = ''
                  or r.status = s.status)
                and (lower(r.company) like
                      '%' || k.kw || '%'
                  or lower(r.role) like
                      '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'
                  or lower(case r.status
                       when 'open' then 'Open'
                       when 'accepted'
                         then 'Referrer accepted'
                       when 'referred'
                         then 'Referred'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'closed' then 'Closed'
                       else r.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_referral_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_referral_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_referral_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Type and status are central referral
-- values (or empty for any).
-- Count a type-filter use; never which type.
create or replace function
  public.record_placement_saved_referral_search_type_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placement_saved_referral_search_type_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_referral_search_type_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_referral_search_type_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_saved_referral_search_type_filter()
  from public, anon;
grant execute on function
  public.record_placement_saved_referral_search_type_filter()
  to authenticated;

create or replace function
  public.admin_placement_saved_referral_search_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedReferralSearchTypeFilterUses',
      public.lifetime_stat(
        'placement_saved_referral_search_type_filter_uses'),
    'placementSavedReferralSearchTypeFilterUsesToday',
      public.daily_stat(
        'placement_saved_referral_search_type_filter_uses'));
end;
$$;
revoke all on function
  public.admin_placement_saved_referral_search_type_filter_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_referral_search_type_filter_stats()
  to authenticated;
