-- People saved mentor searches (v651 BIG) + Clubs
-- saved event search category filter (v651 SMALL).
-- Saved mentor searches: a signed-in person keeps
-- their own searches only (a keyword plus a
-- central mentor area, or all areas); the line
-- naming matching mentors by @username is worked
-- out on open from mentors who are active, not
-- blocked either way, discoverable and still
-- have capacity -- paused, blocked and full
-- mentors never show, nothing about a match is
-- stored and no alerts are sent. Category
-- filter: plain All plus each central category
-- present in your own saved event searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which
-- category. Lifetime counters only grow. Bounds
-- mirror PEOPLE.mentors.savedSearches and
-- CLUBS.savedEventSearches.categoryFilter.

insert into public.site_settings (key, value) values
  ('people_mentor_saved_searches_enabled', 'true'),
  ('clubs_saved_event_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_mentor_saved_searches_added', 0),
  ('people_mentor_saved_searches_edited', 0),
  ('people_mentor_saved_searches_deleted', 0),
  ('people_mentor_saved_searches_views', 0),
  ('clubs_saved_event_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_mentor_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  area text not null default 'all'
    check (area in
      ('all', 'Academics', 'Coding', 'Placements',
        'Clubs', 'Sports', 'Music', 'Design',
        'Research', 'Entrepreneurship',
        'Campus life')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_mentor_saved_searches_user_idx
  on public.people_mentor_saved_searches
  (user_id, created_at desc);

alter table public.people_mentor_saved_searches
  enable row level security;
revoke all on public.people_mentor_saved_searches
  from public, anon;
revoke all on public.people_mentor_saved_searches
  from authenticated;
grant select on public.people_mentor_saved_searches
  to authenticated;
drop policy if exists
  "Own people mentor saved searches only"
  on public.people_mentor_saved_searches;
create policy
  "Own people mentor saved searches only"
  on public.people_mentor_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_mentor_saved_searches')
  then
    alter publication supabase_realtime add table
      public.people_mentor_saved_searches;
  end if;
end $$;

create or replace function
  public.people_mentor_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_mentor_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_mentor_saved_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off), plus mentors who can take mentees
-- for matching while saved searches and mentors
-- are both on: active listings only (paused
-- excluded), blocked either way excluded, active
-- discoverable profiles with an @username, never
-- yourself, and capacity not full.
create or replace function
  public.my_people_mentor_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_mentor_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'people_mentor_saved_searches_views');
    perform public.bump_daily_stat(
      'people_mentor_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'area', s.area,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.people_mentor_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'mentors', case when v_enabled
        and public.people_mentors_enabled()
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'areas', to_jsonb(l.areas),
            'yearBranch', l.year_branch,
            'availability', l.availability,
            'note', l.note,
            'accepting', true)
          order by p.username)
        from public.people_mentor_listings l
        join public.user_profiles p on p.id = l.user_id
        where l.status = 'active'
          and l.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and not public.people_mentor_blocked(
            v_me, l.user_id)
          and public.people_mentor_accepted_count(
                l.user_id) < l.capacity),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_people_mentor_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_mentor_saved_searches(boolean)
  to authenticated;

create or replace function
  public.save_people_mentor_saved_search(
    p_id uuid,
    p_keyword text,
    p_area text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_area text := btrim(coalesce(p_area, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_mentor_saved_searches_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_area not in
        ('all', 'Academics', 'Coding', 'Placements',
          'Clubs', 'Sports', 'Music', 'Design',
          'Research', 'Entrepreneurship',
          'Campus life')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_mentor_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.people_mentor_saved_searches (
      user_id, keyword, area)
    values (v_me, v_keyword, v_area)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_mentor_saved_searches_added');
    perform public.bump_daily_stat(
      'people_mentor_saved_searches_added');
  else
    update public.people_mentor_saved_searches
    set keyword = v_keyword,
        area = v_area,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_mentor_saved_searches_edited');
    perform public.bump_daily_stat(
      'people_mentor_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_mentor_saved_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_people_mentor_saved_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_people_mentor_saved_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_mentor_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_mentor_saved_searches_deleted');
  perform public.bump_daily_stat(
    'people_mentor_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_mentor_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_mentor_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_mentor_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleMentorSavedSearchesNow',
      (select count(*)
        from public.people_mentor_saved_searches),
    'peopleMentorSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_mentor_saved_searches),
    'peopleMentorSavedSearchesAdded',
      public.lifetime_stat(
        'people_mentor_saved_searches_added'),
    'peopleMentorSavedSearchesAddedToday',
      public.daily_stat(
        'people_mentor_saved_searches_added'),
    'peopleMentorSavedSearchesEdited',
      public.lifetime_stat(
        'people_mentor_saved_searches_edited'),
    'peopleMentorSavedSearchesDeleted',
      public.lifetime_stat(
        'people_mentor_saved_searches_deleted'),
    'peopleMentorSavedSearchViews',
      public.lifetime_stat(
        'people_mentor_saved_searches_views'),
    'peopleMentorSavedSearchViewsToday',
      public.daily_stat(
        'people_mentor_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_mentor_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_mentor_saved_search_stats()
  to authenticated;

-- Clubs saved event searches read gains the
-- category filter toggle state (v651 SMALL);
-- otherwise the v650 read is unchanged.
create or replace function
  public.clubs_saved_event_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_saved_event_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'clubs_saved_event_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.clubs_saved_event_search_category_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_clubs_saved_event_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_event_searches_enabled();
  v_admin boolean :=
    (select auth.jwt() -> 'app_metadata' ->> 'role')
      = 'admin';
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'clubs_saved_event_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_event_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'categoryFilterEnabled', public
      .clubs_saved_event_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.club_saved_event_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object(
          'clubSlug', a.club_slug,
          'body', a.body,
          'username', a.author_username)
        order by a.created_at desc)
      from public.club_announcements a
      where not exists (
          select 1 from public.site_settings
          where key = 'clubs_announcements_enabled'
            and value = 'false')
        and (v_admin or exists (
          select 1 from public.club_interests i
          where i.club_slug = a.club_slug
            and i.user_id = v_me))),
      '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
          'clubSlug', e.club_slug,
          'title', e.title,
          'place', e.place,
          'eventDate', e.event_date)
        order by e.event_date, e.title)
      from public.club_event_plans e
      join public.club_interests i
        on i.club_slug = e.club_slug
        and i.user_id = e.user_id
      where e.user_id = v_me
        and not exists (
          select 1 from public.site_settings
          where key = 'clubs_event_planner_enabled'
            and value = 'false')),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_event_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_event_searches(boolean)
  to authenticated;

-- Count a category-filter use; never which category.
create or replace function
  public.record_clubs_saved_event_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .clubs_saved_event_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_event_search_category_filter_uses');
  perform public.bump_daily_stat(
    'clubs_saved_event_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_saved_event_search_category_filter()
  from public, anon;
grant execute on function
  public.record_clubs_saved_event_search_category_filter()
  to authenticated;

create or replace function
  public.admin_clubs_saved_event_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedEventSearchCategoryFilterUses',
      public.lifetime_stat(
        'clubs_saved_event_search_category_filter_uses'),
    'clubsSavedEventSearchCategoryFilterUsesToday',
      public.daily_stat(
        'clubs_saved_event_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_event_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_event_search_category_filter_stats()
  to authenticated;
