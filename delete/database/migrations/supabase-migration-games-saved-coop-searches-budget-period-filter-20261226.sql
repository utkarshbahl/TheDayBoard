-- Games saved co-op searches (v708 BIG)
-- + Split saved budget-challenge search
-- period filter (v708 SMALL). Saved
-- co-op searches: a signed-in person
-- keeps their own searches only (a
-- keyword plus an optional game and an
-- optional status group, both from the
-- central co-op config); the line naming
-- co-op challenges they are part of
-- (game, partner @username, status and
-- target; keyword matches partner, game
-- or status; a chosen game/status
-- restricts) is worked out on open on
-- the server for the two players only.
-- Scores are never in the payload.
-- Nothing about a match is stored and
-- no alerts are sent. Period filter:
-- plain All plus each central period
-- present in your own saved
-- budget-challenge searches (any-period
-- searches only under All), central
-- order, composing with the own-search
-- text. Only a count of uses is
-- recorded, never which period.
-- Lifetime counters only grow. Bounds
-- mirror GAMES.coopChallenges
-- .savedSearches, .games, .statusFilter
-- and SPLIT_GROUPS.budgetChallenge
-- .savedSearches.periodFilter.

insert into public.site_settings (key, value) values
  ('games_saved_coop_searches_enabled',
    'true'),
  ('split_saved_budget_challenge_searches_period_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_saved_coop_searches_added', 0),
  ('games_saved_coop_searches_edited', 0),
  ('games_saved_coop_searches_deleted', 0),
  ('games_saved_coop_searches_views', 0),
  ('split_saved_budget_challenge_search_period_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.games_saved_coop_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  game text not null default ''
    check (game in ('', 'typing', 'trivia',
      'memory', 'merge', 'snake', 'mines',
      'word')),
  status text not null default ''
    check (status in ('', 'invited', 'active',
      'completed', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_saved_coop_searches_user_idx
  on public.games_saved_coop_searches
  (user_id, created_at desc);

alter table
  public.games_saved_coop_searches
  enable row level security;
revoke all on
  public.games_saved_coop_searches
  from public, anon;
revoke all on
  public.games_saved_coop_searches
  from authenticated;
grant select on
  public.games_saved_coop_searches
  to authenticated;
drop policy if exists
  "Own games saved co-op searches only"
  on public.games_saved_coop_searches;
create policy
  "Own games saved co-op searches only"
  on public.games_saved_coop_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_saved_coop_searches')
  then
    alter publication supabase_realtime add table
      public.games_saved_coop_searches;
  end if;
end $$;

create or replace function
  public.games_saved_coop_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'games_saved_coop_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_saved_coop_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_saved_coop_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coop_challenges_enabled();
$$;
revoke all on function
  public.games_saved_coop_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are co-op
-- challenges you are part of: game,
-- partner @username, status group and
-- target. Scores are never in the
-- payload. None while off or while
-- co-op pair challenges are off.
create or replace function
  public.my_games_saved_coop_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .games_saved_coop_searches_enabled();
  v_parent boolean := public
    .games_saved_coop_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_coop_searches_views');
    perform public.bump_daily_stat(
      'games_saved_coop_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.game,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'game', c.game,
                  'partner', '@'
                    || coalesce(pr.username, ''),
                  'status', case
                    when c.status in
                      ('declined', 'cancelled',
                       'expired') then 'closed'
                    else c.status end,
                  'target', c.target_score)
                order by c.created_at desc, c.game)
              from public.game_coop_challenges c
              left join public.user_profiles pr
                on pr.id = case
                  when c.creator_id = v_me
                    then c.partner_id
                  else c.creator_id end
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (c.creator_id = v_me
                  or c.partner_id = v_me)
                and (s.game = ''
                  or c.game = s.game)
                and (s.status = ''
                  or (case
                    when c.status in
                      ('declined', 'cancelled',
                       'expired') then 'closed'
                    else c.status end) = s.status)
                and (lower(coalesce(pr.username, ''))
                      like '%' || k.kw || '%'
                  or lower(c.game) like
                      '%' || k.kw || '%'
                  or lower(c.status) like
                      '%' || k.kw || '%'
                  or (case
                    when c.status in
                      ('declined', 'cancelled',
                       'expired') then 'closed'
                    else c.status end) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_coop_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_coop_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_coop_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Game/status are central co-op values
-- (or empty for any).
create or replace function
  public.save_games_saved_coop_search(
    p_id uuid,
    p_keyword text,
    p_scope text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_game text := btrim(coalesce(p_scope, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.games_saved_coop_searches_enabled()
      or not public
        .games_saved_coop_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_game not in ('', 'typing', 'trivia',
        'memory', 'merge', 'snake', 'mines',
        'word')
      or v_status not in ('', 'invited', 'active',
        'completed', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_saved_coop_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.games_saved_coop_searches (
        user_id, keyword, game, status)
    values (v_me, v_keyword, v_game, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_saved_coop_searches_added');
    perform public.bump_daily_stat(
      'games_saved_coop_searches_added');
  else
    update public.games_saved_coop_searches
    set keyword = v_keyword,
        game = v_game,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'games_saved_coop_searches_edited');
    perform public.bump_daily_stat(
      'games_saved_coop_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_saved_coop_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_games_saved_coop_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_games_saved_coop_search(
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
    public.games_saved_coop_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_coop_searches_deleted');
  perform public.bump_daily_stat(
    'games_saved_coop_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_saved_coop_search(uuid)
  from public, anon;
grant execute on function
  public.delete_games_saved_coop_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_games_saved_coop_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedCoopSearchesNow',
      (select count(*)
        from public.games_saved_coop_searches),
    'gamesSavedCoopSearchPeopleNow',
      (select count(distinct user_id)
        from public.games_saved_coop_searches),
    'gamesSavedCoopSearchesAdded',
      public.lifetime_stat(
        'games_saved_coop_searches_added'),
    'gamesSavedCoopSearchesAddedToday',
      public.daily_stat(
        'games_saved_coop_searches_added'),
    'gamesSavedCoopSearchesEdited',
      public.lifetime_stat(
        'games_saved_coop_searches_edited'),
    'gamesSavedCoopSearchesDeleted',
      public.lifetime_stat(
        'games_saved_coop_searches_deleted'),
    'gamesSavedCoopSearchViews',
      public.lifetime_stat(
        'games_saved_coop_searches_views'),
    'gamesSavedCoopSearchViewsToday',
      public.daily_stat(
        'games_saved_coop_searches_views'));
end;
$$;
revoke all on function
  public.admin_games_saved_coop_search_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_coop_search_stats()
  to authenticated;

create or replace function
  public
    .split_saved_budget_challenge_search_period_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .split_saved_budget_challenge_searches_enabled()
    and public
      .split_saved_budget_challenge_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_budget_challenge_searches_period_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .split_saved_budget_challenge_search_period_filter_enabled()
  from public, anon, authenticated;

-- Saved budget-challenge searches read
-- gains the period filter toggle state
-- (v708 SMALL); otherwise the v707 read
-- is unchanged.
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
    'periodFilterEnabled', public
      .split_saved_budget_challenge_search_period_filter_enabled(),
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

create or replace function
  public
    .record_split_saved_budget_challenge_search_period_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_budget_challenge_search_period_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_budget_challenge_search_period_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_budget_challenge_search_period_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_split_saved_budget_challenge_search_period_filter()
  from public, anon;
grant execute on function
  public
    .record_split_saved_budget_challenge_search_period_filter()
  to authenticated;

-- Count-only stats; never any period detail.
create or replace function
  public
    .admin_split_saved_budget_challenge_search_period_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedBudgetChallengeSearchPeriodFilterUses',
      public.lifetime_stat(
        'split_saved_budget_challenge_search_period_filter_uses'),
    'splitSavedBudgetChallengeSearchPeriodFilterUsesToday',
      public.daily_stat(
        'split_saved_budget_challenge_search_period_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_split_saved_budget_challenge_search_period_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_split_saved_budget_challenge_search_period_filter_stats()
  to authenticated;
