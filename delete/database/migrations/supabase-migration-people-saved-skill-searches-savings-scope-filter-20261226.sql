-- People saved skill searches (v659 BIG) +
-- Split saved savings search scope filter
-- (v659 SMALL). Saved skill searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus a central skill
-- category, or all categories, and a scope:
-- offered or wanted, they can help with, or
-- they want to learn); the line naming the
-- matching skill-swap @usernames is worked out
-- on open from listings that are active and
-- not blocked either way -- paused and blocked
-- people never show, nothing about a match is
-- stored and no alerts are sent. Scope filter:
-- plain All plus each central scope present in
-- your own saved savings searches, composing
-- with the own-search text; only a count of
-- uses is recorded, never which scope.
-- Lifetime counters only grow. Bounds mirror
-- PEOPLE.skillSwap.savedSearches (categories
-- central in PEOPLE.skillSwap.categories) and
-- SPLIT.savingsSavedSearches.scopeFilter.

insert into public.site_settings (key, value) values
  ('people_skill_saved_searches_enabled', 'true'),
  ('split_saved_savings_searches_scope_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_skill_saved_searches_added', 0),
  ('people_skill_saved_searches_edited', 0),
  ('people_skill_saved_searches_deleted', 0),
  ('people_skill_saved_searches_views', 0),
  ('split_saved_savings_search_scope_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_skill_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default 'all'
    check (category in
      ('all', 'Coding', 'Design', 'Music',
        'Languages', 'Academics', 'Sports',
        'Writing', 'Video and photo', 'Cooking',
        'Other')),
  scope text not null default 'all'
    check (scope in ('all', 'offer', 'want')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_skill_saved_searches_user_idx
  on public.people_skill_saved_searches
  (user_id, created_at desc);

alter table public.people_skill_saved_searches
  enable row level security;
revoke all on public.people_skill_saved_searches
  from public, anon;
revoke all on public.people_skill_saved_searches
  from authenticated;
grant select on public.people_skill_saved_searches
  to authenticated;
drop policy if exists
  "Own people skill saved searches only"
  on public.people_skill_saved_searches;
create policy
  "Own people skill saved searches only"
  on public.people_skill_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_skill_saved_searches')
  then
    alter publication supabase_realtime add table
      public.people_skill_saved_searches;
  end if;
end $$;

create or replace function
  public.people_skill_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_skill_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_skill_saved_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off), plus active skill-swap listings
-- for matching while saved searches and the
-- skill swap board are both on: active only
-- (paused excluded), blocked either way
-- excluded, active discoverable profiles with
-- an @username, and never yourself.
create or replace function
  public.my_people_skill_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_skill_saved_searches_enabled();
  v_parent boolean := public.people_skill_swap_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_skill_saved_searches_views');
    perform public.bump_daily_stat(
      'people_skill_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.people_skill_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'listings', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'offerTags', l.offer_tags,
            'wantTags', l.want_tags,
            'offerCategories', l.offer_categories,
            'wantCategories', l.want_categories,
            'availability', l.availability,
            'note', l.note,
            'active', l.active)
          order by lower(p.username))
        from public.people_skill_swap_listings l
        join public.user_profiles p on p.id = l.user_id
        where l.active
          and l.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = l.user_id)
               or (b.blocker_id = l.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_people_skill_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_skill_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_people_skill_saved_search(
    p_id uuid,
    p_keyword text,
    p_category text,
    p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_scope text := btrim(coalesce(p_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_skill_saved_searches_enabled()
      or not public.people_skill_swap_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in
        ('all', 'Coding', 'Design', 'Music',
          'Languages', 'Academics', 'Sports',
          'Writing', 'Video and photo', 'Cooking',
          'Other')
      or v_scope not in ('all', 'offer', 'want') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_skill_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.people_skill_saved_searches (
      user_id, keyword, category, scope)
    values (v_me, v_keyword, v_category, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_skill_saved_searches_added');
    perform public.bump_daily_stat(
      'people_skill_saved_searches_added');
  else
    update public.people_skill_saved_searches
    set keyword = v_keyword,
        category = v_category,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_skill_saved_searches_edited');
    perform public.bump_daily_stat(
      'people_skill_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_skill_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_people_skill_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_skill_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_skill_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_skill_saved_searches_deleted');
  perform public.bump_daily_stat(
    'people_skill_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_skill_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_skill_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_skill_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSkillSavedSearchesNow',
      (select count(*)
        from public.people_skill_saved_searches),
    'peopleSkillSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_skill_saved_searches),
    'peopleSkillSavedSearchesAdded',
      public.lifetime_stat(
        'people_skill_saved_searches_added'),
    'peopleSkillSavedSearchesAddedToday',
      public.daily_stat(
        'people_skill_saved_searches_added'),
    'peopleSkillSavedSearchesEdited',
      public.lifetime_stat(
        'people_skill_saved_searches_edited'),
    'peopleSkillSavedSearchesDeleted',
      public.lifetime_stat(
        'people_skill_saved_searches_deleted'),
    'peopleSkillSavedSearchViews',
      public.lifetime_stat(
        'people_skill_saved_searches_views'),
    'peopleSkillSavedSearchViewsToday',
      public.daily_stat(
        'people_skill_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_skill_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_skill_saved_search_stats()
  to authenticated;

-- Split saved savings searches read gains the
-- scope filter toggle state (v659 SMALL);
-- otherwise the v658 read is unchanged.
create or replace function
  public.split_saved_savings_search_scope_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_savings_searches_enabled()
    and (public.split_goals_enabled()
      or public.split_savings_club_enabled())
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_savings_searches_scope_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_savings_search_scope_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_split_saved_savings_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .split_saved_savings_searches_enabled();
  v_goals boolean := public.split_goals_enabled();
  v_clubs boolean := public.split_savings_club_enabled();
  v_parent boolean := v_goals or v_clubs;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_savings_searches_views');
    perform public.bump_daily_stat(
      'split_saved_savings_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'scopeFilterEnabled', public
      .split_saved_savings_search_scope_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_savings_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'goals', case when v_enabled and v_goals
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', g.id,
            'title', g.title,
            'target', g.target,
            'saved', g.saved)
          order by g.created_at)
        from public.split_savings_goals g
        where g.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'clubs', case when v_enabled and v_clubs
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', t.id,
            'name', t.name,
            'goalAmount', t.goal_amount,
            'status', case when t.closed_at is not null
              then 'closed' else 'open' end,
            'savedTotal', coalesce((
              select sum(c.amount)
                from public.split_savings_club_contributions c
               where c.club_id = t.id), 0))
          order by t.created_at)
        from public.split_savings_clubs t
        where public.is_split_savings_club_member(
          t.id, v_me)),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_split_saved_savings_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_savings_searches(boolean)
  to authenticated;

-- Count a scope-filter use; never which scope.
create or replace function
  public.record_split_saved_savings_search_scope_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_savings_search_scope_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_savings_search_scope_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_savings_search_scope_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_savings_search_scope_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_savings_search_scope_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_savings_search_scope_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedSavingsSearchScopeFilterUses',
      public.lifetime_stat(
        'split_saved_savings_search_scope_filter_uses'),
    'splitSavedSavingsSearchScopeFilterUsesToday',
      public.daily_stat(
        'split_saved_savings_search_scope_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_savings_search_scope_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_savings_search_scope_filter_stats()
  to authenticated;
