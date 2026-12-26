-- Coding saved contest-team searches
-- (v699 BIG) + Academics saved
-- team-assignment search status filter
-- (v699 SMALL). Saved contest-team
-- searches: a signed-in person keeps
-- their own searches only (a keyword plus
-- an optional platform from the central
-- contest-team platforms); the line naming
-- contest teams they belong to only
-- (contest, platform and start date and
-- time as the panel shows them; keyword
-- matches contest or platform; a chosen
-- platform restricts) is worked out on
-- open on the server for accepted members
-- only. Team board notes, links and the
-- member list are never in the payload.
-- Nothing about a match is stored and no
-- alerts are sent. Status filter: plain
-- All plus each central status present in
-- your own saved team-assignment searches
-- (any-status searches only under All),
-- central status order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which status.
-- Lifetime counters only grow. Bounds
-- mirror CODING.contestTeams,
-- CODING.contestTeams.savedSearches,
-- ACADEMICS.teamAssignments.savedSearches
-- and ACADEMICS.teamAssignments
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('coding_contest_team_saved_searches_enabled', 'true'),
  ('team_assignment_saved_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_contest_team_saved_searches_added', 0),
  ('coding_contest_team_saved_searches_edited', 0),
  ('coding_contest_team_saved_searches_deleted', 0),
  ('coding_contest_team_saved_searches_views', 0),
  ('team_assignment_saved_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_contest_team_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  platform text not null default ''
    check (platform in ('', 'codeforces', 'leetcode',
      'codechef', 'atcoder', 'hackerearth',
      'hackerrank', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_contest_team_saved_searches_user_idx
  on public.coding_contest_team_saved_searches
  (user_id, created_at desc);

alter table public.coding_contest_team_saved_searches
  enable row level security;
revoke all on public.coding_contest_team_saved_searches
  from public, anon;
revoke all on public.coding_contest_team_saved_searches
  from authenticated;
grant select on public.coding_contest_team_saved_searches
  to authenticated;
drop policy if exists
  "Own coding contest team saved searches only"
  on public.coding_contest_team_saved_searches;
create policy
  "Own coding contest team saved searches only"
  on public.coding_contest_team_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_contest_team_saved_searches')
  then
    alter publication supabase_realtime add table
      public.coding_contest_team_saved_searches;
  end if;
end $$;

create or replace function
  public.coding_contest_team_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_contest_team_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_contest_team_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_contest_team_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_contest_teams_enabled();
$$;
revoke all on function
  public.coding_contest_team_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are contest
-- teams you belong to only (accepted
-- member): contest, platform and start
-- date and time. Team board notes, links
-- and the member list are never in the
-- payload. None while off or while
-- contest teams are off.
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

-- Add or edit your own saved search.
-- Platform is a central contest-team
-- platform (or empty for any).
create or replace function
  public.save_coding_contest_team_saved_search(
    p_id uuid,
    p_keyword text,
    p_platform text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_platform text := btrim(coalesce(p_platform, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.coding_contest_team_saved_searches_enabled()
      or not public
        .coding_contest_team_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_platform not in ('', 'codeforces',
        'leetcode', 'codechef', 'atcoder',
        'hackerearth', 'hackerrank', 'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_contest_team_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.coding_contest_team_saved_searches (
        user_id, keyword, platform)
    values (v_me, v_keyword, v_platform)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_contest_team_saved_searches_added');
    perform public.bump_daily_stat(
      'coding_contest_team_saved_searches_added');
  else
    update public.coding_contest_team_saved_searches
    set keyword = v_keyword,
        platform = v_platform,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_contest_team_saved_searches_edited');
    perform public.bump_daily_stat(
      'coding_contest_team_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_contest_team_saved_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_coding_contest_team_saved_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_contest_team_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_contest_team_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_contest_team_saved_searches_deleted');
  perform public.bump_daily_stat(
    'coding_contest_team_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_contest_team_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_contest_team_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_contest_team_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestTeamSavedSearchesNow',
      (select count(*)
        from public.coding_contest_team_saved_searches),
    'contestTeamSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_contest_team_saved_searches),
    'contestTeamSavedSearchesAdded',
      public.lifetime_stat(
        'coding_contest_team_saved_searches_added'),
    'contestTeamSavedSearchesAddedToday',
      public.daily_stat(
        'coding_contest_team_saved_searches_added'),
    'contestTeamSavedSearchesEdited',
      public.lifetime_stat(
        'coding_contest_team_saved_searches_edited'),
    'contestTeamSavedSearchesDeleted',
      public.lifetime_stat(
        'coding_contest_team_saved_searches_deleted'),
    'contestTeamSavedSearchViews',
      public.lifetime_stat(
        'coding_contest_team_saved_searches_views'),
    'contestTeamSavedSearchViewsToday',
      public.daily_stat(
        'coding_contest_team_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_contest_team_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_contest_team_saved_search_stats()
  to authenticated;

create or replace function
  public.team_assignment_saved_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .team_assignment_saved_searches_enabled()
    and public
      .team_assignment_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'team_assignment_saved_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.team_assignment_saved_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved team-assignment searches read
-- gains the status filter toggle state
-- (v699 SMALL); otherwise the v698 read
-- is unchanged.
create or replace function
  public.my_team_assignment_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .team_assignment_saved_searches_enabled();
  v_parent boolean := public
    .team_assignment_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'team_assignment_saved_searches_views');
    perform public.bump_daily_stat(
      'team_assignment_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .team_assignment_saved_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', a.title,
                  'subject', a.subject,
                  'status', a.derived_status,
                  'dueOn', a.due_on)
                order by a.due_on, a.created_at desc, a.id)
              from (
                select t.id, t.title, t.subject,
                  t.due_on, t.created_at,
                  case
                    when count(st.id) > 0
                      and count(st.id) filter (
                        where st.status = 'done')
                        = count(st.id)
                      then 'done'
                    when count(st.id) filter (
                        where st.status in
                          ('doing', 'done')) > 0
                      then 'doing'
                    else 'planned' end
                    as derived_status
                from public.team_assignments t
                join public.team_assignment_members m
                  on m.assignment_id = t.id
                  and m.user_id = v_me
                left join
                  public.team_assignment_subtasks st
                  on st.assignment_id = t.id
                group by t.id, t.title, t.subject,
                  t.due_on, t.created_at) a
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.subject = ''
                  or lower(a.subject) like
                    '%' || replace(replace(replace(
                      lower(btrim(s.subject)),
                      '\', '\\'), '%', '\%'),
                      '_', '\_') || '%')
                and (s.status = ''
                  or a.derived_status = s.status)
                and (lower(a.title) like
                      '%' || k.kw || '%'
                  or lower(a.subject) like
                      '%' || k.kw || '%'
                  or lower(a.derived_status) like
                      '%' || k.kw || '%'
                  or lower(case a.derived_status
                       when 'planned' then 'Planned'
                       when 'doing' then 'Doing'
                       when 'done' then 'Done'
                       else a.derived_status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.team_assignment_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_team_assignment_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_team_assignment_saved_searches(boolean)
  to authenticated;

-- Count a status-filter use; never
-- which status.
create or replace function
  public.record_team_assignment_saved_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .team_assignment_saved_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'team_assignment_saved_search_status_filter_uses');
  perform public.bump_daily_stat(
    'team_assignment_saved_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_team_assignment_saved_search_status_filter()
  from public, anon;
grant execute on function
  public.record_team_assignment_saved_search_status_filter()
  to authenticated;

create or replace function
  public.admin_team_assignment_saved_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'teamAssignmentSavedSearchStatusFilterUses',
      public.lifetime_stat(
        'team_assignment_saved_search_status_filter_uses'),
    'teamAssignmentSavedSearchStatusFilterUsesToday',
      public.daily_stat(
        'team_assignment_saved_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_team_assignment_saved_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_team_assignment_saved_search_status_filter_stats()
  to authenticated;
