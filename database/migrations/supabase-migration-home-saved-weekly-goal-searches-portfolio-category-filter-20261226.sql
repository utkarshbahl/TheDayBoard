-- Home saved weekly goal searches (v682
-- BIG) + People saved portfolio search
-- category filter (v682 SMALL). Saved
-- weekly goal searches: a signed-in person
-- keeps their own searches only (a keyword
-- plus an optional goal kind from the
-- central weekly goal kinds); the line
-- naming their own weekly goals for the
-- current week that match (keyword in the
-- title or kind; a chosen kind restricts)
-- is worked out on open on the server from
-- the caller's own goals only, with
-- progress exactly as the planner shows
-- it. Nothing about a match is stored and
-- no alerts are sent. Category filter:
-- plain All plus each central skill
-- category present in your own saved
-- portfolio searches (any-category
-- searches only under All), central
-- category order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which category.
-- Lifetime counters only grow. Bounds
-- mirror HOME.weeklyGoals.savedSearches,
-- HOME.weeklyGoals.kinds,
-- PEOPLE.portfolio.savedSearches and
-- PEOPLE.portfolio.savedSearches
-- .categoryFilter.

insert into public.site_settings (key, value) values
  ('home_weekly_goal_saved_searches_enabled',
    'true'),
  ('people_portfolio_saved_search_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('home_weekly_goal_saved_searches_added', 0),
  ('home_weekly_goal_saved_searches_edited', 0),
  ('home_weekly_goal_saved_searches_deleted', 0),
  ('home_weekly_goal_saved_searches_views', 0),
  ('people_portfolio_saved_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.home_weekly_goal_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  kind text not null default ''
    check (kind in ('', 'study', 'coding', 'games',
      'jam', 'assignments', 'flashcards', 'custom')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  home_weekly_goal_saved_searches_user_idx
  on public.home_weekly_goal_saved_searches
  (user_id, created_at desc);

alter table public.home_weekly_goal_saved_searches
  enable row level security;
revoke all on public.home_weekly_goal_saved_searches
  from public, anon;
revoke all on public.home_weekly_goal_saved_searches
  from authenticated;
grant select on public.home_weekly_goal_saved_searches
  to authenticated;
drop policy if exists
  "Own home weekly goal saved searches only"
  on public.home_weekly_goal_saved_searches;
create policy
  "Own home weekly goal saved searches only"
  on public.home_weekly_goal_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'home_weekly_goal_saved_searches')
  then
    alter publication supabase_realtime add table
      public.home_weekly_goal_saved_searches;
  end if;
end $$;

create or replace function
  public.home_weekly_goal_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'home_weekly_goal_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.home_weekly_goal_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_weekly_goal_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_weekly_goals_enabled();
$$;
revoke all on function
  public.home_weekly_goal_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Central kind label, mirroring HOME.weeklyGoals.kinds.
create or replace function
  public.home_weekly_goal_kind_label(p_kind text)
returns text language sql immutable security definer
set search_path = '' as $$
  select case p_kind
    when 'study' then 'Study minutes'
    when 'coding' then 'Coding problems'
    when 'games' then 'Games plays'
    when 'jam' then 'Jam listening minutes'
    when 'assignments' then 'Assignments done'
    when 'flashcards' then 'Flashcards reviewed'
    when 'custom' then 'Custom goal'
    else p_kind end;
$$;
revoke all on function
  public.home_weekly_goal_kind_label(text)
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are the caller's own
-- weekly goals for the current week only,
-- keyword in the title or kind, a chosen
-- kind restricts, progress as the planner
-- shows it. None while off or while the
-- planner is off.
create or replace function
  public.my_home_weekly_goal_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.home_weekly_goal_saved_searches_enabled();
  v_parent boolean := public
    .home_weekly_goal_saved_searches_parent_enabled();
  v_week date := public.home_weekly_goal_week_start();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'home_weekly_goal_saved_searches_views');
    perform public.bump_daily_stat(
      'home_weekly_goal_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'kind', s.kind,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', coalesce(
                    nullif(btrim(g.title), ''),
                    public.home_weekly_goal_kind_label(
                      g.kind)),
                  'kind', g.kind,
                  'progress',
                    (p ->> 'progress')::int,
                  'target', g.target,
                  'unit', g.unit,
                  'done', (p ->> 'progress')::int
                    >= g.target)
                order by g.created_at, g.id)
              from public.home_weekly_goals g
              cross join lateral (
                select public.home_weekly_goal_progress(
                  v_me, g.kind, g.week_start,
                  g.manual_progress) as p) x
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where g.user_id = v_me
                and g.week_start = v_week
                and (s.kind = '' or g.kind = s.kind)
                and (
                  lower(g.title) like
                    '%' || k.kw || '%'
                  or lower(public
                      .home_weekly_goal_kind_label(g.kind))
                    like '%' || k.kw || '%'
                  or g.kind like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.home_weekly_goal_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_home_weekly_goal_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_home_weekly_goal_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. Kind
-- must come from the central list (or be
-- empty for all kinds).
create or replace function
  public.save_home_weekly_goal_saved_search(
    p_id uuid,
    p_keyword text,
    p_kind text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .home_weekly_goal_saved_searches_enabled()
      or not public
        .home_weekly_goal_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_kind not in ('', 'study', 'coding',
        'games', 'jam', 'assignments',
        'flashcards', 'custom') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.home_weekly_goal_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.home_weekly_goal_saved_searches (
        user_id, keyword, kind)
    values (v_me, v_keyword, v_kind)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'home_weekly_goal_saved_searches_added');
    perform public.bump_daily_stat(
      'home_weekly_goal_saved_searches_added');
  else
    update public.home_weekly_goal_saved_searches
    set keyword = v_keyword,
        kind = v_kind,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'home_weekly_goal_saved_searches_edited');
    perform public.bump_daily_stat(
      'home_weekly_goal_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_home_weekly_goal_saved_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_home_weekly_goal_saved_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_home_weekly_goal_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.home_weekly_goal_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'home_weekly_goal_saved_searches_deleted');
  perform public.bump_daily_stat(
    'home_weekly_goal_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_home_weekly_goal_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_home_weekly_goal_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_home_weekly_goal_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeWeeklyGoalSavedSearchesNow',
      (select count(*)
        from public.home_weekly_goal_saved_searches),
    'homeWeeklyGoalSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.home_weekly_goal_saved_searches),
    'homeWeeklyGoalSavedSearchesAdded',
      public.lifetime_stat(
        'home_weekly_goal_saved_searches_added'),
    'homeWeeklyGoalSavedSearchesAddedToday',
      public.daily_stat(
        'home_weekly_goal_saved_searches_added'),
    'homeWeeklyGoalSavedSearchesEdited',
      public.lifetime_stat(
        'home_weekly_goal_saved_searches_edited'),
    'homeWeeklyGoalSavedSearchesDeleted',
      public.lifetime_stat(
        'home_weekly_goal_saved_searches_deleted'),
    'homeWeeklyGoalSavedSearchViews',
      public.lifetime_stat(
        'home_weekly_goal_saved_searches_views'),
    'homeWeeklyGoalSavedSearchViewsToday',
      public.daily_stat(
        'home_weekly_goal_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_home_weekly_goal_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_home_weekly_goal_saved_search_stats()
  to authenticated;

create or replace function
  public.people_portfolio_saved_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_portfolio_saved_searches_enabled()
    and public
      .people_portfolio_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_portfolio_saved_search_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_portfolio_saved_search_category_filter_enabled()
  from public, anon, authenticated;

-- People saved portfolio searches read gains
-- the category filter toggle state (v682
-- SMALL); otherwise the v681 read is
-- unchanged.
create or replace function
  public.my_people_portfolio_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_portfolio_saved_searches_enabled();
  v_parent boolean := public
    .people_portfolio_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_portfolio_saved_searches_views');
    perform public.bump_daily_stat(
      'people_portfolio_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .people_portfolio_saved_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', p.username,
                  'headline', pf.headline,
                  'skills', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'category', sk.category,
                        'tag', sk.tag)
                      order by sk.created_at, sk.id)
                    from public
                      .profile_portfolio_skills sk
                    where sk.user_id = p.id),
                    '[]'::jsonb))
                order by p.username)
              from public.user_profiles p
              join public.profile_portfolios pf
                on pf.user_id = p.id and pf.visible
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.id <> v_me
                and p.is_active = true
                and p.is_discoverable = true
                and public.people_portfolio_visible(p.id)
                and (s.category = ''
                  or exists (select 1 from public
                      .profile_portfolio_skills sc
                    where sc.user_id = p.id
                      and sc.category = s.category))
                and (
                  lower(p.username) like
                    '%' || k.kw || '%'
                  or lower('@' || p.username) like
                    '%' || k.kw || '%'
                  or lower(pf.headline) like
                    '%' || k.kw || '%'
                  or exists (select 1 from public
                      .profile_portfolio_skills sm
                    where sm.user_id = p.id
                      and (lower(sm.tag) like
                            '%' || k.kw || '%'
                        or lower(sm.category) like
                            '%' || k.kw || '%'))))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_portfolio_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_portfolio_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_portfolio_saved_searches(boolean)
  to authenticated;

-- Count a category-filter use; never which category.
create or replace function
  public.record_people_portfolio_saved_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_portfolio_saved_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_portfolio_saved_search_category_filter_uses');
  perform public.bump_daily_stat(
    'people_portfolio_saved_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_portfolio_saved_search_category_filter()
  from public, anon;
grant execute on function
  public.record_people_portfolio_saved_search_category_filter()
  to authenticated;

create or replace function
  public.admin_people_portfolio_saved_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peoplePortfolioSavedSearchCategoryFilterUses',
      public.lifetime_stat(
        'people_portfolio_saved_search_category_filter_uses'),
    'peoplePortfolioSavedSearchCategoryFilterUsesToday',
      public.daily_stat(
        'people_portfolio_saved_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_portfolio_saved_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_portfolio_saved_search_category_filter_stats()
  to authenticated;
