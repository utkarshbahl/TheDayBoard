-- Games saved ladder searches (v683 BIG)
-- + Home saved weekly goal search kind
-- filter (v683 SMALL). Saved ladder
-- searches: a signed-in person keeps their
-- own searches only (a keyword plus an
-- optional central ladder game); the line
-- naming the friends ladders they belong
-- to (organiser or accepted member) that
-- match (keyword in the ladder name or
-- game; a chosen game restricts), with
-- state and week exactly as the ladder
-- panel shows them, is worked out on open
-- on the server. Standings, scores and
-- member counts are never in the payload.
-- Nothing about a match is stored and no
-- alerts are sent. Kind filter: plain All
-- plus each central goal kind present in
-- your own saved weekly goal searches
-- (any-kind searches only under All),
-- central kind order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which kind. Lifetime
-- counters only grow. Bounds mirror
-- GAMES.savedLadderSearches,
-- GAMES.friendsLadder.games,
-- HOME.weeklyGoals.savedSearches and
-- HOME.weeklyGoals.savedSearches
-- .kindFilter.

insert into public.site_settings (key, value) values
  ('games_saved_ladder_searches_enabled',
    'true'),
  ('home_weekly_goal_saved_search_kind_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_saved_ladder_searches_added', 0),
  ('games_saved_ladder_searches_edited', 0),
  ('games_saved_ladder_searches_deleted', 0),
  ('games_saved_ladder_searches_views', 0),
  ('home_weekly_goal_saved_search_kind_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.games_saved_ladder_searches (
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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_saved_ladder_searches_user_idx
  on public.games_saved_ladder_searches
  (user_id, created_at desc);

alter table public.games_saved_ladder_searches
  enable row level security;
revoke all on public.games_saved_ladder_searches
  from public, anon;
revoke all on public.games_saved_ladder_searches
  from authenticated;
grant select on public.games_saved_ladder_searches
  to authenticated;
drop policy if exists
  "Own games saved ladder searches only"
  on public.games_saved_ladder_searches;
create policy
  "Own games saved ladder searches only"
  on public.games_saved_ladder_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_saved_ladder_searches')
  then
    alter publication supabase_realtime add table
      public.games_saved_ladder_searches;
  end if;
end $$;

create or replace function
  public.games_saved_ladder_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'games_saved_ladder_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_saved_ladder_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_saved_ladder_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_friends_ladder_enabled();
$$;
revoke all on function
  public.games_saved_ladder_searches_parent_enabled()
  from public, anon, authenticated;

-- Central game name, mirroring GAMES.meta.
create or replace function
  public.games_ladder_game_name(p_game text)
returns text language sql immutable security definer
set search_path = '' as $$
  select case p_game
    when 'typing' then 'Key Rush'
    when 'trivia' then 'Brain Rush'
    when 'memory' then 'Pair Up'
    when 'merge' then 'Merge 2048'
    when 'snake' then 'Sky Snake'
    when 'mines' then 'Minefield'
    when 'word' then 'Word Duel'
    else p_game end;
$$;
revoke all on function
  public.games_ladder_game_name(text)
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only ladders the
-- caller belongs to (organiser or accepted
-- member; invited, declined, left, removed
-- and other people's ladders never show),
-- keyword in the ladder name or game, a
-- chosen game restricts, state and the
-- current Mon-Sun week as the ladder panel
-- shows them. None while off or while
-- friends ladders are off.
create or replace function
  public.my_games_saved_ladder_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_ladder_searches_enabled();
  v_parent boolean := public
    .games_saved_ladder_searches_parent_enabled();
  v_week date := (date_trunc('week',
    now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_ladder_searches_views');
    perform public.bump_daily_stat(
      'games_saved_ladder_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', l.title,
                  'game', l.game,
                  'status', l.status,
                  'weekStart', case
                    when l.status = 'open'
                    then v_week end,
                  'weekEnd', case
                    when l.status = 'open'
                    then v_week + 6 end)
                order by l.created_at, l.id)
              from public.game_friends_ladders l
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (l.organiser_id = v_me
                  or exists (select 1 from public
                      .game_friends_ladder_members m
                    where m.ladder_id = l.id
                      and m.user_id = v_me
                      and m.status = 'accepted'))
                and (s.game = '' or l.game = s.game)
                and (
                  lower(l.title) like
                    '%' || k.kw || '%'
                  or lower(public
                      .games_ladder_game_name(l.game))
                    like '%' || k.kw || '%'
                  or l.game like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_ladder_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_ladder_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_ladder_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. Game
-- must come from the central ladder list
-- (or be empty for any game).
create or replace function
  public.save_games_saved_ladder_search(
    p_id uuid,
    p_keyword text,
    p_game text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_game text := btrim(coalesce(p_game, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .games_saved_ladder_searches_enabled()
      or not public
        .games_saved_ladder_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_game not in ('', 'typing', 'trivia',
        'memory', 'merge', 'snake', 'mines',
        'word') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_saved_ladder_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.games_saved_ladder_searches (
        user_id, keyword, game)
    values (v_me, v_keyword, v_game)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_saved_ladder_searches_added');
    perform public.bump_daily_stat(
      'games_saved_ladder_searches_added');
  else
    update public.games_saved_ladder_searches
    set keyword = v_keyword,
        game = v_game,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'games_saved_ladder_searches_edited');
    perform public.bump_daily_stat(
      'games_saved_ladder_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_saved_ladder_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_games_saved_ladder_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_games_saved_ladder_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.games_saved_ladder_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_ladder_searches_deleted');
  perform public.bump_daily_stat(
    'games_saved_ladder_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_saved_ladder_search(uuid)
  from public, anon;
grant execute on function
  public.delete_games_saved_ladder_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_games_saved_ladder_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedLadderSearchesNow',
      (select count(*)
        from public.games_saved_ladder_searches),
    'gamesSavedLadderSearchPeopleNow',
      (select count(distinct user_id)
        from public.games_saved_ladder_searches),
    'gamesSavedLadderSearchesAdded',
      public.lifetime_stat(
        'games_saved_ladder_searches_added'),
    'gamesSavedLadderSearchesAddedToday',
      public.daily_stat(
        'games_saved_ladder_searches_added'),
    'gamesSavedLadderSearchesEdited',
      public.lifetime_stat(
        'games_saved_ladder_searches_edited'),
    'gamesSavedLadderSearchesDeleted',
      public.lifetime_stat(
        'games_saved_ladder_searches_deleted'),
    'gamesSavedLadderSearchViews',
      public.lifetime_stat(
        'games_saved_ladder_searches_views'),
    'gamesSavedLadderSearchViewsToday',
      public.daily_stat(
        'games_saved_ladder_searches_views'));
end;
$$;
revoke all on function
  public.admin_games_saved_ladder_search_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_ladder_search_stats()
  to authenticated;

create or replace function
  public.home_weekly_goal_saved_search_kind_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_weekly_goal_saved_searches_enabled()
    and public
      .home_weekly_goal_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'home_weekly_goal_saved_search_kind_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_weekly_goal_saved_search_kind_filter_enabled()
  from public, anon, authenticated;

-- Home saved weekly goal searches read gains
-- the kind filter toggle state (v683
-- SMALL); otherwise the v682 read is
-- unchanged.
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
    'kindFilterEnabled', public
      .home_weekly_goal_saved_search_kind_filter_enabled(),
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

-- Count a kind-filter use; never which kind.
create or replace function
  public.record_home_weekly_goal_saved_search_kind_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .home_weekly_goal_saved_search_kind_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'home_weekly_goal_saved_search_kind_filter_uses');
  perform public.bump_daily_stat(
    'home_weekly_goal_saved_search_kind_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_home_weekly_goal_saved_search_kind_filter()
  from public, anon;
grant execute on function
  public.record_home_weekly_goal_saved_search_kind_filter()
  to authenticated;

create or replace function
  public.admin_home_weekly_goal_saved_search_kind_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeWeeklyGoalSavedSearchKindFilterUses',
      public.lifetime_stat(
        'home_weekly_goal_saved_search_kind_filter_uses'),
    'homeWeeklyGoalSavedSearchKindFilterUsesToday',
      public.daily_stat(
        'home_weekly_goal_saved_search_kind_filter_uses'));
end;
$$;
revoke all on function
  public.admin_home_weekly_goal_saved_search_kind_filter_stats()
  from public, anon;
grant execute on function
  public.admin_home_weekly_goal_saved_search_kind_filter_stats()
  to authenticated;
