-- Coding saved peer searches (v660 BIG) +
-- People saved skill search category filter
-- (v660 SMALL). Saved peer searches: a signed-in
-- person keeps their own searches only (a keyword
-- matched against coding peers' @username and
-- handles, an optional central DSA topic matched
-- only in problem titles a peer made public, and
-- an optional platform they have a handle on);
-- the line naming matching @usernames is worked
-- out on open -- blocked either way and
-- non-discoverable people never show, private
-- problem logs and private topic progress are
-- never read, nothing about a match is stored
-- and no alerts are sent. Category filter: plain
-- All plus each central category present in your
-- own saved skill searches, composing with the
-- own-search text; only a count of uses is
-- recorded, never which category. Lifetime
-- counters only grow. Bounds mirror
-- CODING.peerSavedSearches (topics central in
-- CODING.topics.list) and PEOPLE.skillSwap
-- .savedSearches.categoryFilter.

insert into public.site_settings (key, value) values
  ('coding_peer_saved_searches_enabled', 'true'),
  ('people_skill_saved_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_peer_saved_searches_added', 0),
  ('coding_peer_saved_searches_edited', 0),
  ('coding_peer_saved_searches_deleted', 0),
  ('coding_peer_saved_searches_views', 0),
  ('people_skill_saved_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_peer_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  topic text not null default ''
    check (topic in ('', 'Arrays', 'Strings',
      'Linked List', 'Stack', 'Queue', 'Hashing',
      'Binary Search', 'Two Pointers',
      'Sliding Window', 'Recursion', 'Sorting',
      'Trees', 'Binary Search Tree', 'Heap',
      'Graph', 'Dynamic Programming', 'Greedy',
      'Backtracking', 'Bit Manipulation', 'Math')),
  platform text not null default ''
    check (platform in ('', 'Codeforces', 'LeetCode')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_peer_saved_searches_user_idx
  on public.coding_peer_saved_searches
  (user_id, created_at desc);

alter table public.coding_peer_saved_searches
  enable row level security;
revoke all on public.coding_peer_saved_searches
  from public, anon;
revoke all on public.coding_peer_saved_searches
  from authenticated;
grant select on public.coding_peer_saved_searches
  to authenticated;
drop policy if exists
  "Own coding peer saved searches only"
  on public.coding_peer_saved_searches;
create policy
  "Own coding peer saved searches only"
  on public.coding_peer_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_peer_saved_searches')
  then
    alter publication supabase_realtime add table
      public.coding_peer_saved_searches;
  end if;
end $$;

create or replace function
  public.coding_peer_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_peer_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_peer_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_peer_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('coding_peer_log_enabled',
                  'coding_problem_log_enabled')
      and value = 'false');
$$;
revoke all on function
  public.coding_peer_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off), plus coding peers for matching
-- while saved searches and peer compare are both
-- on: active discoverable profiles with an
-- @username and a coding handle, never yourself,
-- blocked either way excluded. Public problem
-- titles are included only when that peer made
-- their log public; private logs never read.
create or replace function
  public.my_coding_peer_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_peer_saved_searches_enabled();
  v_parent boolean :=
    public.coding_peer_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_peer_saved_searches_views');
    perform public.bump_daily_stat(
      'coding_peer_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'topic', s.topic,
          'platform', s.platform,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.coding_peer_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'peers', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'codeforcesHandle',
              coalesce(c.codeforces_handle, ''),
            'leetcodeUsername',
              coalesce(c.leetcode_username, ''),
            'publicTitles', case
              when coalesce(p.coding_problem_log_public,
                            false)
              then coalesce((
                select jsonb_agg(l.title)
                from public.coding_problem_log l
                where l.user_id = c.user_id),
                '[]'::jsonb)
              else '[]'::jsonb end)
          order by lower(p.username))
        from public.coding_profiles c
        join public.user_profiles p on p.id = c.user_id
        where c.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and (nullif(btrim(coalesce(
                 c.codeforces_handle, '')), '')
                 is not null
               or nullif(btrim(coalesce(
                 c.leetcode_username, '')), '')
                 is not null)
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = c.user_id)
               or (b.blocker_id = c.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_coding_peer_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_peer_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_coding_peer_saved_search(
    p_id uuid,
    p_keyword text,
    p_topic text,
    p_platform text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_platform text := btrim(coalesce(p_platform, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_peer_saved_searches_enabled()
      or not public
        .coding_peer_saved_searches_parent_enabled() then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_topic not in ('', 'Arrays', 'Strings',
        'Linked List', 'Stack', 'Queue', 'Hashing',
        'Binary Search', 'Two Pointers',
        'Sliding Window', 'Recursion', 'Sorting',
        'Trees', 'Binary Search Tree', 'Heap',
        'Graph', 'Dynamic Programming', 'Greedy',
        'Backtracking', 'Bit Manipulation', 'Math')
      or v_platform not in
        ('', 'Codeforces', 'LeetCode') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_peer_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_peer_saved_searches (
      user_id, keyword, topic, platform)
    values (v_me, v_keyword, v_topic, v_platform)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_peer_saved_searches_added');
    perform public.bump_daily_stat(
      'coding_peer_saved_searches_added');
  else
    update public.coding_peer_saved_searches
    set keyword = v_keyword,
        topic = v_topic,
        platform = v_platform,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_peer_saved_searches_edited');
    perform public.bump_daily_stat(
      'coding_peer_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_peer_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_peer_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_peer_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_peer_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_peer_saved_searches_deleted');
  perform public.bump_daily_stat(
    'coding_peer_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_peer_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_peer_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_peer_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingPeerSavedSearchesNow',
      (select count(*)
        from public.coding_peer_saved_searches),
    'codingPeerSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_peer_saved_searches),
    'codingPeerSavedSearchesAdded',
      public.lifetime_stat(
        'coding_peer_saved_searches_added'),
    'codingPeerSavedSearchesAddedToday',
      public.daily_stat(
        'coding_peer_saved_searches_added'),
    'codingPeerSavedSearchesEdited',
      public.lifetime_stat(
        'coding_peer_saved_searches_edited'),
    'codingPeerSavedSearchesDeleted',
      public.lifetime_stat(
        'coding_peer_saved_searches_deleted'),
    'codingPeerSavedSearchViews',
      public.lifetime_stat(
        'coding_peer_saved_searches_views'),
    'codingPeerSavedSearchViewsToday',
      public.daily_stat(
        'coding_peer_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_peer_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_peer_saved_search_stats()
  to authenticated;

-- People saved skill searches read gains the
-- category filter toggle state (v660 SMALL);
-- otherwise the v659 read is unchanged.
create or replace function
  public.people_skill_saved_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_skill_saved_searches_enabled()
    and public.people_skill_swap_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_skill_saved_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_skill_saved_search_category_filter_enabled()
  from public, anon, authenticated;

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
    'categoryFilterEnabled', public
      .people_skill_saved_search_category_filter_enabled(),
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

-- Count a category-filter use; never which one.
create or replace function
  public.record_people_skill_saved_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_skill_saved_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_skill_saved_search_category_filter_uses');
  perform public.bump_daily_stat(
    'people_skill_saved_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_skill_saved_search_category_filter()
  from public, anon;
grant execute on function
  public.record_people_skill_saved_search_category_filter()
  to authenticated;

create or replace function
  public.admin_people_skill_saved_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSkillSavedSearchCategoryFilterUses',
      public.lifetime_stat(
        'people_skill_saved_search_category_filter_uses'),
    'peopleSkillSavedSearchCategoryFilterUsesToday',
      public.daily_stat(
        'people_skill_saved_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_skill_saved_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_skill_saved_search_category_filter_stats()
  to authenticated;
