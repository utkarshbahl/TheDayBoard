-- Split saved budget-challenge searches
-- (v707 BIG) + Jam saved theme search
-- scope filter (v707 SMALL). Saved
-- budget-challenge searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional weekly or
-- monthly period, as the central budget
-- challenge defines them, and an
-- optional active or closed status); the
-- line naming budget challenges in
-- groups they belong to (category,
-- period, status, group, started-by
-- @username and dates; keyword matches
-- category, group, period or status; a
-- chosen period/status restricts) is
-- worked out on open on the server for
-- group members only. Member lists and
-- progress are never in the payload.
-- Nothing about a match is stored and
-- no alerts are sent. Scope filter:
-- plain All plus each central scope
-- present in your own saved theme
-- searches (any-scope searches only
-- under All), central order, composing
-- with the own-search text. Only a
-- count of uses is recorded, never
-- which scope. Lifetime counters only
-- grow. Bounds mirror SPLIT_GROUPS
-- .budgetChallenge.savedSearches,
-- .budgetChallenge.periods and
-- LISTENING.savedThemeSearches
-- .scopeFilter.

insert into public.site_settings (key, value) values
  ('split_saved_budget_challenge_searches_enabled',
    'true'),
  ('jam_saved_theme_searches_scope_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_budget_challenge_searches_added', 0),
  ('split_saved_budget_challenge_searches_edited', 0),
  ('split_saved_budget_challenge_searches_deleted', 0),
  ('split_saved_budget_challenge_searches_views', 0),
  ('jam_saved_theme_search_scope_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_budget_challenge_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  period text not null default ''
    check (period in ('', 'weekly', 'monthly')),
  status text not null default ''
    check (status in ('', 'active', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_budget_challenge_searches_user_idx
  on public.split_saved_budget_challenge_searches
  (user_id, created_at desc);

alter table
  public.split_saved_budget_challenge_searches
  enable row level security;
revoke all on
  public.split_saved_budget_challenge_searches
  from public, anon;
revoke all on
  public.split_saved_budget_challenge_searches
  from authenticated;
grant select on
  public.split_saved_budget_challenge_searches
  to authenticated;
drop policy if exists
  "Own split saved budget challenge searches only"
  on public.split_saved_budget_challenge_searches;
create policy
  "Own split saved budget challenge searches only"
  on public.split_saved_budget_challenge_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_budget_challenge_searches')
  then
    alter publication supabase_realtime add table
      public.split_saved_budget_challenge_searches;
  end if;
end $$;

create or replace function
  public.split_saved_budget_challenge_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'split_saved_budget_challenge_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_budget_challenge_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .split_saved_budget_challenge_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_budget_challenge_enabled();
$$;
revoke all on function
  public
    .split_saved_budget_challenge_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are budget
-- challenges in groups you belong to:
-- category, period, status, group,
-- started-by @username and dates.
-- Member lists and progress are never
-- in the payload. None while off or
-- while budget challenges are off.
create or replace function
  public.my_split_saved_budget_challenge_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .split_saved_budget_challenge_searches_enabled();
  v_parent boolean := public
    .split_saved_budget_challenge_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_budget_challenge_searches_views');
    perform public.bump_daily_stat(
      'split_saved_budget_challenge_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.period,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'category', c.category,
                  'scope', c.period_kind,
                  'status', c.status,
                  'group', g.name,
                  'creator', '@'
                    || coalesce(pr.username, ''),
                  'start', c.period_start,
                  'end', c.period_end)
                order by c.period_start desc,
                  c.category, g.name)
              from public.split_group_budget_challenges c
              join public.split_groups g
                on g.id = c.group_id
              left join public.user_profiles pr
                on pr.id = c.created_by
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where public.is_split_group_member(
                  c.group_id, v_me)
                and (s.period = ''
                  or c.period_kind = s.period)
                and (s.status = ''
                  or c.status = s.status)
                and (lower(c.category) like
                      '%' || k.kw || '%'
                  or lower(g.name) like
                      '%' || k.kw || '%'
                  or lower(c.period_kind) like
                      '%' || k.kw || '%'
                  or lower(c.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.split_saved_budget_challenge_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_budget_challenge_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_budget_challenge_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Period/status are central budget
-- challenge values (or empty for any).
create or replace function
  public.save_split_saved_budget_challenge_search(
    p_id uuid,
    p_keyword text,
    p_scope text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_period text := btrim(coalesce(p_scope, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .split_saved_budget_challenge_searches_enabled()
      or not public
        .split_saved_budget_challenge_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_period not in ('', 'weekly', 'monthly')
      or v_status not in ('', 'active', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_budget_challenge_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.split_saved_budget_challenge_searches (
        user_id, keyword, period, status)
    values (v_me, v_keyword, v_period, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_budget_challenge_searches_added');
    perform public.bump_daily_stat(
      'split_saved_budget_challenge_searches_added');
  else
    update public.split_saved_budget_challenge_searches
    set keyword = v_keyword,
        period = v_period,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_budget_challenge_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_budget_challenge_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_budget_challenge_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_budget_challenge_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_split_saved_budget_challenge_search(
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
    public.split_saved_budget_challenge_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_budget_challenge_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_budget_challenge_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_budget_challenge_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_budget_challenge_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_budget_challenge_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedBudgetChallengeSearchesNow',
      (select count(*)
        from public.split_saved_budget_challenge_searches),
    'splitSavedBudgetChallengeSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_budget_challenge_searches),
    'splitSavedBudgetChallengeSearchesAdded',
      public.lifetime_stat(
        'split_saved_budget_challenge_searches_added'),
    'splitSavedBudgetChallengeSearchesAddedToday',
      public.daily_stat(
        'split_saved_budget_challenge_searches_added'),
    'splitSavedBudgetChallengeSearchesEdited',
      public.lifetime_stat(
        'split_saved_budget_challenge_searches_edited'),
    'splitSavedBudgetChallengeSearchesDeleted',
      public.lifetime_stat(
        'split_saved_budget_challenge_searches_deleted'),
    'splitSavedBudgetChallengeSearchViews',
      public.lifetime_stat(
        'split_saved_budget_challenge_searches_views'),
    'splitSavedBudgetChallengeSearchViewsToday',
      public.daily_stat(
        'split_saved_budget_challenge_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_budget_challenge_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_budget_challenge_search_stats()
  to authenticated;

create or replace function
  public.jam_saved_theme_search_scope_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_saved_theme_searches_enabled()
    and public.jam_saved_theme_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'jam_saved_theme_searches_scope_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.jam_saved_theme_search_scope_filter_enabled()
  from public, anon, authenticated;

-- Saved theme searches read gains the
-- scope filter toggle state (v707
-- SMALL); otherwise the v706 read is
-- unchanged.
create or replace function
  public.my_jam_saved_theme_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .jam_saved_theme_searches_enabled();
  v_parent boolean := public
    .jam_saved_theme_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'jam_saved_theme_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_theme_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'scopeFilterEnabled', public
      .jam_saved_theme_search_scope_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'theme', t.theme,
                  'scope', t.scope,
                  'status', t.status,
                  'host', t.host)
                order by t.theme, t.status, t.host)
              from (
                select distinct
                  x.theme, x.scope, x.status, x.host
                from (
                  select r.theme_text as theme,
                    case when r.theme_preset is not null
                      then 'preset' else 'custom' end
                      as scope,
                    'open' as status,
                    '@' || coalesce(pr.username, '')
                      as host
                  from public.listening_rooms r
                  left join public.user_profiles pr
                    on pr.id = r.host_id
                  where r.theme_text is not null
                    and r.expires_at > now()
                    and (r.host_id = v_me
                      or exists (select 1
                        from public.listening_members m
                        where m.room_code = r.code
                          and m.user_id = v_me))
                  union all
                  select o.label,
                    case when o.preset is not null
                      then 'preset' else 'custom' end,
                    v.status,
                    '@' || coalesce(pr.username, '')
                  from public.jam_theme_vote_options o
                  join public.jam_theme_votes v
                    on v.id = o.vote_id
                  join public.listening_rooms r
                    on r.code = o.room_code
                  left join public.user_profiles pr
                    on pr.id = r.host_id
                  where o.suggested_by = v_me
                    or v.opened_by = v_me
                    or exists (select 1
                        from public.jam_theme_vote_ballots b
                        where b.vote_id = v.id
                          and b.user_id = v_me)
                    or exists (select 1
                        from public.listening_members m
                        where m.room_code = r.code
                          and m.user_id = v_me)
                ) x
              ) t
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.scope = '' or t.scope = s.scope)
                and (s.status = ''
                  or t.status = s.status)
                and (lower(t.theme) like
                      '%' || k.kw || '%'
                  or lower(t.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_theme_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_theme_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_theme_searches(boolean)
  to authenticated;

-- Count a scope-filter use; never
-- which scope.
create or replace function
  public.record_jam_saved_theme_search_scope_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .jam_saved_theme_search_scope_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_theme_search_scope_filter_uses');
  perform public.bump_daily_stat(
    'jam_saved_theme_search_scope_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_saved_theme_search_scope_filter()
  from public, anon;
grant execute on function
  public.record_jam_saved_theme_search_scope_filter()
  to authenticated;

create or replace function
  public.admin_jam_saved_theme_search_scope_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedThemeSearchScopeFilterUses',
      public.lifetime_stat(
        'jam_saved_theme_search_scope_filter_uses'),
    'jamSavedThemeSearchScopeFilterUsesToday',
      public.daily_stat(
        'jam_saved_theme_search_scope_filter_uses'));
end;
$$;
revoke all on function
  public.admin_jam_saved_theme_search_scope_filter_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_theme_search_scope_filter_stats()
  to authenticated;
