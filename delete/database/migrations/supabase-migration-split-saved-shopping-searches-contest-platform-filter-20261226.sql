-- Split saved shopping searches
-- (v700 BIG) + Coding saved contest-team
-- search platform filter (v700 SMALL).
-- Saved shopping searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional status
-- from the group shopping list's central
-- filters; a list with anything still
-- needed is Needed, otherwise Bought
-- when it has bought items, Empty when
-- it has nothing); the line naming the
-- group shopping lists they belong to
-- that match it (group name and status;
-- keyword matches the group name or
-- status; a chosen status restricts) is
-- worked out on open on the server for
-- members only. Items, prices and the
-- member list are never in the payload.
-- Nothing about a match is stored and no
-- alerts are sent. Platform filter:
-- plain All plus each central platform
-- present in your own saved contest-team
-- searches (any-platform searches only
-- under All), central platform order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which platform. Lifetime
-- counters only grow. Bounds mirror
-- SPLIT.shoppingSavedSearches,
-- SPLIT_GROUPS.shopping,
-- CODING.contestTeams.savedSearches and
-- CODING.contestTeams.savedSearches
-- .platformFilter.

insert into public.site_settings (key, value) values
  ('split_saved_shopping_searches_enabled', 'true'),
  ('coding_contest_team_saved_searches_platform_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_shopping_searches_added', 0),
  ('split_saved_shopping_searches_edited', 0),
  ('split_saved_shopping_searches_deleted', 0),
  ('split_saved_shopping_searches_views', 0),
  ('coding_contest_team_saved_search_platform_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_shopping_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'needed', 'bought')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_shopping_searches_user_idx
  on public.split_saved_shopping_searches
  (user_id, created_at desc);

alter table public.split_saved_shopping_searches
  enable row level security;
revoke all on public.split_saved_shopping_searches
  from public, anon;
revoke all on public.split_saved_shopping_searches
  from authenticated;
grant select on public.split_saved_shopping_searches
  to authenticated;
drop policy if exists
  "Own split saved shopping searches only"
  on public.split_saved_shopping_searches;
create policy
  "Own split saved shopping searches only"
  on public.split_saved_shopping_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_shopping_searches')
  then
    alter publication supabase_realtime add table
      public.split_saved_shopping_searches;
  end if;
end $$;

create or replace function
  public.split_saved_shopping_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_saved_shopping_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_shopping_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_saved_shopping_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_shopping_enabled();
$$;
revoke all on function
  public.split_saved_shopping_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are group
-- shopping lists you belong to only:
-- group name and status (Needed when
-- anything is still needed, otherwise
-- Bought when it has bought items, Empty
-- when it has nothing). Items, prices
-- and the member list are never in the
-- payload. None while off or while the
-- group shopping list is off.
create or replace function
  public.my_split_saved_shopping_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .split_saved_shopping_searches_enabled();
  v_parent boolean := public
    .split_saved_shopping_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_shopping_searches_views');
    perform public.bump_daily_stat(
      'split_saved_shopping_searches_views');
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
                  'groupName', g.name,
                  'status', g.derived_status)
                order by g.name, g.created_at desc, g.id)
              from (
                select gr.id, gr.name, gr.created_at,
                  case
                    when count(i.id) filter (
                        where i.bought_at is null) > 0
                      then 'needed'
                    when count(i.id) > 0
                      then 'bought'
                    else 'empty' end
                    as derived_status
                from public.split_groups gr
                join public.split_group_members m
                  on m.group_id = gr.id
                  and m.user_id = v_me
                left join
                  public.split_group_shopping_items i
                  on i.group_id = gr.id
                group by gr.id, gr.name,
                  gr.created_at) g
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.status = ''
                  or g.derived_status = s.status)
                and (lower(g.name) like
                      '%' || k.kw || '%'
                  or lower(g.derived_status) like
                      '%' || k.kw || '%'
                  or lower(case g.derived_status
                       when 'needed' then 'Needed'
                       when 'bought' then 'Bought'
                       when 'empty' then 'Empty'
                       else g.derived_status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.split_saved_shopping_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_shopping_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_shopping_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central group shopping
-- status (or empty for any).
create or replace function
  public.save_split_saved_shopping_search(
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
  if not public.split_saved_shopping_searches_enabled()
      or not public
        .split_saved_shopping_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'needed', 'bought') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_shopping_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.split_saved_shopping_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_shopping_searches_added');
    perform public.bump_daily_stat(
      'split_saved_shopping_searches_added');
  else
    update public.split_saved_shopping_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_shopping_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_shopping_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_shopping_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_shopping_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_split_saved_shopping_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_shopping_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_shopping_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_shopping_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_shopping_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_shopping_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_shopping_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedShoppingSearchesNow',
      (select count(*)
        from public.split_saved_shopping_searches),
    'splitSavedShoppingSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_shopping_searches),
    'splitSavedShoppingSearchesAdded',
      public.lifetime_stat(
        'split_saved_shopping_searches_added'),
    'splitSavedShoppingSearchesAddedToday',
      public.daily_stat(
        'split_saved_shopping_searches_added'),
    'splitSavedShoppingSearchesEdited',
      public.lifetime_stat(
        'split_saved_shopping_searches_edited'),
    'splitSavedShoppingSearchesDeleted',
      public.lifetime_stat(
        'split_saved_shopping_searches_deleted'),
    'splitSavedShoppingSearchViews',
      public.lifetime_stat(
        'split_saved_shopping_searches_views'),
    'splitSavedShoppingSearchViewsToday',
      public.daily_stat(
        'split_saved_shopping_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_shopping_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_shopping_search_stats()
  to authenticated;

create or replace function
  public.coding_contest_team_saved_search_platform_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .coding_contest_team_saved_searches_enabled()
    and public
      .coding_contest_team_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_contest_team_saved_searches_platform_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_contest_team_saved_search_platform_filter_enabled()
  from public, anon, authenticated;

-- Saved contest-team searches read
-- gains the platform filter toggle state
-- (v700 SMALL); otherwise the v699 read
-- is unchanged.
create or replace function
  public.my_coding_contest_team_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .coding_contest_team_saved_searches_enabled();
  v_parent boolean := public
    .coding_contest_team_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_contest_team_saved_searches_views');
    perform public.bump_daily_stat(
      'coding_contest_team_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'platformFilterEnabled', public
      .coding_contest_team_saved_search_platform_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'platform', s.platform,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'contest', t.contest,
                  'platform', t.platform,
                  'startsAt', t.starts_at)
                order by t.starts_at, t.created_at desc, t.id)
              from public.coding_contest_teams t
              join public.coding_contest_team_members m
                on m.team_id = t.id
                and m.user_id = v_me
                and m.status = 'accepted'
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.platform = ''
                  or t.platform = s.platform)
                and (lower(t.contest) like
                      '%' || k.kw || '%'
                  or lower(t.platform) like
                      '%' || k.kw || '%'
                  or lower(case t.platform
                       when 'codeforces' then 'Codeforces'
                       when 'leetcode' then 'LeetCode'
                       when 'codechef' then 'CodeChef'
                       when 'atcoder' then 'AtCoder'
                       when 'hackerearth' then 'HackerEarth'
                       when 'hackerrank' then 'HackerRank'
                       when 'other' then 'Other'
                       else t.platform end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_contest_team_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_contest_team_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_contest_team_saved_searches(boolean)
  to authenticated;

-- Count a platform-filter use; never
-- which platform.
create or replace function
  public.record_coding_contest_team_saved_search_platform_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_contest_team_saved_search_platform_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_contest_team_saved_search_platform_filter_uses');
  perform public.bump_daily_stat(
    'coding_contest_team_saved_search_platform_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_contest_team_saved_search_platform_filter()
  from public, anon;
grant execute on function
  public.record_coding_contest_team_saved_search_platform_filter()
  to authenticated;

create or replace function
  public.admin_coding_contest_team_saved_search_platform_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestTeamSavedSearchPlatformFilterUses',
      public.lifetime_stat(
        'coding_contest_team_saved_search_platform_filter_uses'),
    'contestTeamSavedSearchPlatformFilterUsesToday',
      public.daily_stat(
        'coding_contest_team_saved_search_platform_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_contest_team_saved_search_platform_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_contest_team_saved_search_platform_filter_stats()
  to authenticated;
