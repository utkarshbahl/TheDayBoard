-- People saved language searches
-- (v689 BIG) + Bus saved ride-buddy
-- search direction filter (v689 SMALL).
-- Saved language searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional central
-- language and/or level and a scope:
-- speaks, wants to practise, or either,
-- from the central language exchange
-- lists); the line naming visible
-- exchange profiles only (@username
-- with speaks and wants and their
-- levels, as the exchange shows them;
-- keyword matches @username or
-- language; a chosen language, level
-- or scope restricts) is worked out on
-- open on the server reusing exchange
-- visibility exactly: active opt-in
-- listings, discoverable profiles,
-- blocked both ways and self excluded.
-- Notes, availability and contact are
-- never in the payload. Nothing about
-- a match is stored and no alerts are
-- sent. Direction filter: plain All
-- plus each central direction present
-- in your own saved ride-buddy
-- searches (any-direction searches
-- only under All), central direction
-- order, composing with the own-search
-- text. Only a count of uses is
-- recorded, never which direction.
-- Lifetime counters only grow. Bounds
-- mirror PEOPLE.languageExchange,
-- PEOPLE.languageExchange.savedSearches,
-- BUS.rideBuddy.savedSearches and
-- BUS.rideBuddy.savedSearches
-- .directionFilter.

insert into public.site_settings (key, value) values
  ('people_language_saved_searches_enabled',
    'true'),
  ('bus_ride_buddy_saved_searches_direction_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_language_saved_searches_added', 0),
  ('people_language_saved_searches_edited', 0),
  ('people_language_saved_searches_deleted', 0),
  ('people_language_saved_searches_views', 0),
  ('bus_ride_buddy_saved_search_direction_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_language_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  language text not null default ''
    check (language in ('', 'English', 'Hindi',
      'Punjabi', 'Bengali', 'Tamil', 'Telugu',
      'Malayalam', 'Kannada', 'Marathi',
      'Gujarati', 'Urdu', 'Sanskrit', 'Assamese',
      'Odia', 'Nepali', 'French', 'German',
      'Spanish', 'Portuguese', 'Italian',
      'Japanese', 'Korean', 'Mandarin', 'Arabic',
      'Russian')),
  level text not null default ''
    check (level in ('', 'Beginner',
      'Elementary', 'Intermediate', 'Advanced',
      'Fluent')),
  scope text not null default 'all'
    check (scope in ('all', 'speak', 'want')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_language_saved_searches_user_idx
  on public.people_language_saved_searches
  (user_id, created_at desc);

alter table public.people_language_saved_searches
  enable row level security;
revoke all on public.people_language_saved_searches
  from public, anon;
revoke all on public.people_language_saved_searches
  from authenticated;
grant select on public.people_language_saved_searches
  to authenticated;
drop policy if exists
  "Own people language saved searches only"
  on public.people_language_saved_searches;
create policy
  "Own people language saved searches only"
  on public.people_language_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_language_saved_searches')
  then
    alter publication supabase_realtime add table
      public.people_language_saved_searches;
  end if;
end $$;

create or replace function
  public.people_language_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'people_language_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_language_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_language_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_language_exchange_enabled();
$$;
revoke all on function
  public.people_language_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are visible
-- exchange profiles only, exactly as the
-- exchange shows them to you: other
-- active opt-in listings with a
-- discoverable profile, blocked pairs
-- excluded either way, self excluded;
-- keyword in @username or language on
-- the scoped side, a chosen language or
-- level restricts that same entry.
-- Only @username, speaks and wants with
-- levels are in the payload; notes,
-- availability and contact never are.
-- None while off or while language
-- exchange is off.
create or replace function
  public.my_people_language_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_language_saved_searches_enabled();
  v_parent boolean := public
    .people_language_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_language_saved_searches_views');
    perform public.bump_daily_stat(
      'people_language_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'language', s.language,
          'level', s.level,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', p.username,
                  'speak', l.speak,
                  'want', l.want)
                order by lower(p.username))
              from public
                .people_language_exchange_listings l
              join public.user_profiles p
                on p.id = l.user_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where l.user_id <> v_me
                and l.active
                and p.is_active = true
                and p.is_discoverable = true
                and p.username is not null
                and btrim(p.username) <> ''
                and not exists (
                  select 1
                  from public.user_blocks b
                  where (b.blocker_id = v_me
                         and b.blocked_id
                           = l.user_id)
                     or (b.blocker_id
                           = l.user_id
                         and b.blocked_id
                           = v_me))
                and exists (
                  select 1 from (
                    select elem, 'speak' as side
                    from jsonb_array_elements(
                      l.speak) elem
                    union all
                    select elem, 'want' as side
                    from jsonb_array_elements(
                      l.want) elem) e
                  where (s.scope = 'all'
                      or s.scope = e.side)
                    and (s.language = ''
                      or e.elem ->> 'language'
                        = s.language)
                    and (s.level = ''
                      or e.elem ->> 'level'
                        = s.level)
                    and (lower(p.username) like
                          '%' || k.kw || '%'
                      or lower(
                          e.elem ->> 'language')
                        like '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_language_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_language_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_language_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Language and level must be central
-- ones (or empty for any) and scope
-- speaks, wants or either.
create or replace function
  public.save_people_language_saved_search(
    p_id uuid,
    p_keyword text,
    p_language text,
    p_level text,
    p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_language text := btrim(coalesce(p_language, ''));
  v_level text := btrim(coalesce(p_level, ''));
  v_scope text := btrim(coalesce(p_scope, 'all'));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .people_language_saved_searches_enabled()
      or not public
        .people_language_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_language not in ('', 'English', 'Hindi',
        'Punjabi', 'Bengali', 'Tamil', 'Telugu',
        'Malayalam', 'Kannada', 'Marathi',
        'Gujarati', 'Urdu', 'Sanskrit', 'Assamese',
        'Odia', 'Nepali', 'French', 'German',
        'Spanish', 'Portuguese', 'Italian',
        'Japanese', 'Korean', 'Mandarin', 'Arabic',
        'Russian')
      or v_level not in ('', 'Beginner',
        'Elementary', 'Intermediate', 'Advanced',
        'Fluent')
      or v_scope not in ('all', 'speak', 'want') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_language_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.people_language_saved_searches (
        user_id, keyword, language, level, scope)
    values (v_me, v_keyword, v_language,
      v_level, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_language_saved_searches_added');
    perform public.bump_daily_stat(
      'people_language_saved_searches_added');
  else
    update public.people_language_saved_searches
    set keyword = v_keyword,
        language = v_language,
        level = v_level,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_language_saved_searches_edited');
    perform public.bump_daily_stat(
      'people_language_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_language_saved_search(
    uuid, text, text, text, text)
  from public, anon;
grant execute on function
  public.save_people_language_saved_search(
    uuid, text, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_language_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_language_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_language_saved_searches_deleted');
  perform public.bump_daily_stat(
    'people_language_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_language_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_language_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_language_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleLanguageSavedSearchesNow',
      (select count(*)
        from public.people_language_saved_searches),
    'peopleLanguageSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_language_saved_searches),
    'peopleLanguageSavedSearchesAdded',
      public.lifetime_stat(
        'people_language_saved_searches_added'),
    'peopleLanguageSavedSearchesAddedToday',
      public.daily_stat(
        'people_language_saved_searches_added'),
    'peopleLanguageSavedSearchesEdited',
      public.lifetime_stat(
        'people_language_saved_searches_edited'),
    'peopleLanguageSavedSearchesDeleted',
      public.lifetime_stat(
        'people_language_saved_searches_deleted'),
    'peopleLanguageSavedSearchViews',
      public.lifetime_stat(
        'people_language_saved_searches_views'),
    'peopleLanguageSavedSearchViewsToday',
      public.daily_stat(
        'people_language_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_language_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_language_saved_search_stats()
  to authenticated;

create or replace function
  public.bus_ride_buddy_saved_search_direction_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .bus_ride_buddy_saved_searches_enabled()
    and public
      .bus_ride_buddy_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'bus_ride_buddy_saved_searches_direction_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.bus_ride_buddy_saved_search_direction_filter_enabled()
  from public, anon, authenticated;

-- Bus saved ride-buddy searches read
-- gains the direction filter toggle
-- state (v689 SMALL); otherwise the
-- v688 read is unchanged.
create or replace function
  public.my_bus_ride_buddy_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .bus_ride_buddy_saved_searches_enabled();
  v_parent boolean := public
    .bus_ride_buddy_saved_searches_parent_enabled();
  v_campus text := 'LNMIIT';
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'bus_ride_buddy_saved_searches_views');
    perform public.bump_daily_stat(
      'bus_ride_buddy_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'directionFilterEnabled', public
      .bus_ride_buddy_saved_search_direction_filter_enabled(),
    'stops', case when v_enabled and v_parent
      then to_jsonb(public.bus_ride_buddy_stops())
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'direction', s.direction,
          'stop', s.stop,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'from', p.from_stop,
                  'to', p.to_stop,
                  'date', to_char(p.ride_date,
                    'YYYY-MM-DD'),
                  'earliest', to_char(
                    p.earliest_time, 'HH24:MI'),
                  'latest', to_char(
                    p.latest_time, 'HH24:MI'),
                  'status', p.status,
                  'buddies', case
                    when p.status = 'active' then coalesce((
                      select jsonb_agg(
                          pr.username
                          order by pr.username)
                      from public.bus_ride_buddy_plans q
                      join public.user_profiles pr
                        on pr.id = q.user_id
                      where q.user_id <> v_me
                        and q.status = 'active'
                        and q.from_stop = p.from_stop
                        and q.to_stop = p.to_stop
                        and q.ride_date = p.ride_date
                        and q.earliest_time
                          <= p.latest_time
                        and q.latest_time
                          >= p.earliest_time
                        and not public
                          .bus_ride_buddy_expired(
                            q.ride_date,
                            q.latest_time)
                        and pr.username is not null
                        and btrim(pr.username) <> ''
                        and not exists (
                          select 1
                          from public.user_blocks b
                          where (b.blocker_id = v_me
                                 and b.blocked_id
                                   = q.user_id)
                             or (b.blocker_id
                                   = q.user_id
                                 and b.blocked_id
                                   = v_me)))
                      , '[]'::jsonb)
                    else '[]'::jsonb end)
                order by p.ride_date,
                  p.earliest_time, p.created_at, p.id)
              from public.bus_ride_buddy_plans p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.user_id = v_me
                and not public.bus_ride_buddy_expired(
                  p.ride_date, p.latest_time)
                and (s.direction = ''
                  or (s.direction = 'from_campus'
                    and p.from_stop = v_campus)
                  or (s.direction = 'to_campus'
                    and p.to_stop = v_campus))
                and (s.stop = ''
                  or s.stop = p.from_stop
                  or s.stop = p.to_stop)
                and (
                  lower(p.from_stop) like
                    '%' || k.kw || '%'
                  or lower(p.to_stop) like
                    '%' || k.kw || '%'
                  or lower(p.status) like
                    '%' || k.kw || '%'
                  or lower(case p.status
                       when 'active' then 'Active'
                       when 'cancelled'
                         then 'Cancelled'
                       else p.status end) like
                    '%' || k.kw || '%'
                  or lower(case
                       when p.from_stop = v_campus
                         then 'Leaving campus from_campus'
                       when p.to_stop = v_campus
                         then 'Heading to campus to_campus'
                       else '' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.bus_ride_buddy_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_ride_buddy_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_ride_buddy_saved_searches(boolean)
  to authenticated;

-- Count a direction-filter use; never
-- which direction.
create or replace function
  public.record_bus_ride_buddy_saved_search_direction_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .bus_ride_buddy_saved_search_direction_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_ride_buddy_saved_search_direction_filter_uses');
  perform public.bump_daily_stat(
    'bus_ride_buddy_saved_search_direction_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_ride_buddy_saved_search_direction_filter()
  from public, anon;
grant execute on function
  public.record_bus_ride_buddy_saved_search_direction_filter()
  to authenticated;

create or replace function
  public.admin_bus_ride_buddy_saved_search_direction_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busRideBuddySavedSearchDirectionFilterUses',
      public.lifetime_stat(
        'bus_ride_buddy_saved_search_direction_filter_uses'),
    'busRideBuddySavedSearchDirectionFilterUsesToday',
      public.daily_stat(
        'bus_ride_buddy_saved_search_direction_filter_uses'));
end;
$$;
revoke all on function
  public.admin_bus_ride_buddy_saved_search_direction_filter_stats()
  from public, anon;
grant execute on function
  public.admin_bus_ride_buddy_saved_search_direction_filter_stats()
  to authenticated;
