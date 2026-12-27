-- Games saved bracket searches
-- (v701 BIG) + Split saved shopping
-- search status filter (v701 SMALL).
-- Saved bracket searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional central
-- bracket game and/or size); the line
-- naming the brackets they belong to
-- (organiser or accepted participant)
-- that match it (name, game, size and
-- state as the bracket panel shows them;
-- keyword matches the name, game or
-- state; a chosen game/size restricts)
-- is worked out on open on the server
-- for members only. Scores, the member
-- list and the join code are never in
-- the payload. Nothing about a match is
-- stored and no alerts are sent. Status
-- filter: plain All plus each central
-- shopping status present in your own
-- saved shopping searches (any-status
-- searches only under All), central
-- status order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which status.
-- Lifetime counters only grow. Bounds
-- mirror GAMES.savedBracketSearches,
-- GAMES.bracketTournaments,
-- SPLIT.shoppingSavedSearches and
-- SPLIT.shoppingSavedSearches
-- .statusFilter.

insert into public.site_settings (key, value) values
  ('games_saved_bracket_searches_enabled', 'true'),
  ('split_saved_shopping_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_saved_bracket_searches_added', 0),
  ('games_saved_bracket_searches_edited', 0),
  ('games_saved_bracket_searches_deleted', 0),
  ('games_saved_bracket_searches_views', 0),
  ('split_saved_shopping_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.games_saved_bracket_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  game text not null default ''
    check (game in ('', 'typing', 'trivia',
      'memory', 'merge', 'snake', 'mines', 'word')),
  size integer
    check (size is null or size in (4, 8, 16)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_saved_bracket_searches_user_idx
  on public.games_saved_bracket_searches
  (user_id, created_at desc);

alter table public.games_saved_bracket_searches
  enable row level security;
revoke all on public.games_saved_bracket_searches
  from public, anon;
revoke all on public.games_saved_bracket_searches
  from authenticated;
grant select on public.games_saved_bracket_searches
  to authenticated;
drop policy if exists
  "Own games saved bracket searches only"
  on public.games_saved_bracket_searches;
create policy
  "Own games saved bracket searches only"
  on public.games_saved_bracket_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_saved_bracket_searches')
  then
    alter publication supabase_realtime add table
      public.games_saved_bracket_searches;
  end if;
end $$;

create or replace function
  public.games_saved_bracket_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_saved_bracket_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_saved_bracket_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_saved_bracket_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_bracket_tournaments_enabled();
$$;
revoke all on function
  public.games_saved_bracket_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are brackets
-- you belong to only (organiser or
-- accepted participant; invited people
-- are excluded): name, game, size and
-- state. Scores, the member list and the
-- join code are never in the payload.
-- None while off or while bracket
-- tournaments are off.
create or replace function
  public.my_games_saved_bracket_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .games_saved_bracket_searches_enabled();
  v_parent boolean := public
    .games_saved_bracket_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_bracket_searches_views');
    perform public.bump_daily_stat(
      'games_saved_bracket_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'size', s.size,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', b.title,
                  'game', b.game,
                  'size', b.size,
                  'status', b.status)
                order by b.created_at desc, b.id)
              from public.game_brackets b
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (b.organiser_id = v_me
                  or exists (select 1
                    from public
                      .game_bracket_participants p
                    where p.bracket_id = b.id
                      and p.user_id = v_me
                      and p.status = 'accepted'))
                and (s.game = '' or b.game = s.game)
                and (s.size is null
                  or b.size = s.size)
                and (lower(b.title) like
                      '%' || k.kw || '%'
                  or lower(b.game) like
                      '%' || k.kw || '%'
                  or lower(case b.game
                       when 'typing' then 'Key Rush'
                       when 'trivia' then 'Brain Rush'
                       when 'memory' then 'Pair Up'
                       when 'merge' then 'Merge 2048'
                       when 'snake' then 'Sky Snake'
                       when 'mines' then 'Minefield'
                       when 'word' then 'Word Duel'
                       else b.game end) like
                    '%' || k.kw || '%'
                  or lower(b.status) like
                      '%' || k.kw || '%'
                  or lower(case b.status
                       when 'open'
                         then 'Open — waiting to start'
                       when 'running' then 'Running'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       else b.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.games_saved_bracket_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_bracket_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_bracket_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Game/size are central bracket values
-- (or empty/null for any).
create or replace function
  public.save_games_saved_bracket_search(
    p_id uuid,
    p_keyword text,
    p_game text,
    p_size integer)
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
  if not public.games_saved_bracket_searches_enabled()
      or not public
        .games_saved_bracket_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_game not in ('', 'typing', 'trivia',
        'memory', 'merge', 'snake', 'mines', 'word')
      or (p_size is not null
        and p_size not in (4, 8, 16)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_saved_bracket_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.games_saved_bracket_searches (
        user_id, keyword, game, size)
    values (v_me, v_keyword, v_game, p_size)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_saved_bracket_searches_added');
    perform public.bump_daily_stat(
      'games_saved_bracket_searches_added');
  else
    update public.games_saved_bracket_searches
    set keyword = v_keyword,
        game = v_game,
        size = p_size,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'games_saved_bracket_searches_edited');
    perform public.bump_daily_stat(
      'games_saved_bracket_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_saved_bracket_search(
    uuid, text, text, integer)
  from public, anon;
grant execute on function
  public.save_games_saved_bracket_search(
    uuid, text, text, integer)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_games_saved_bracket_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.games_saved_bracket_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_bracket_searches_deleted');
  perform public.bump_daily_stat(
    'games_saved_bracket_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_saved_bracket_search(uuid)
  from public, anon;
grant execute on function
  public.delete_games_saved_bracket_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_games_saved_bracket_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedBracketSearchesNow',
      (select count(*)
        from public.games_saved_bracket_searches),
    'gamesSavedBracketSearchPeopleNow',
      (select count(distinct user_id)
        from public.games_saved_bracket_searches),
    'gamesSavedBracketSearchesAdded',
      public.lifetime_stat(
        'games_saved_bracket_searches_added'),
    'gamesSavedBracketSearchesAddedToday',
      public.daily_stat(
        'games_saved_bracket_searches_added'),
    'gamesSavedBracketSearchesEdited',
      public.lifetime_stat(
        'games_saved_bracket_searches_edited'),
    'gamesSavedBracketSearchesDeleted',
      public.lifetime_stat(
        'games_saved_bracket_searches_deleted'),
    'gamesSavedBracketSearchViews',
      public.lifetime_stat(
        'games_saved_bracket_searches_views'),
    'gamesSavedBracketSearchViewsToday',
      public.daily_stat(
        'games_saved_bracket_searches_views'));
end;
$$;
revoke all on function
  public.admin_games_saved_bracket_search_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_bracket_search_stats()
  to authenticated;

create or replace function
  public.split_saved_shopping_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_shopping_searches_enabled()
    and public
      .split_saved_shopping_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_shopping_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_shopping_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved shopping searches read gains the
-- status filter toggle state (v701
-- SMALL); otherwise the v700 read is
-- unchanged.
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
    'statusFilterEnabled', public
      .split_saved_shopping_search_status_filter_enabled(),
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

-- Count a status-filter use; never
-- which status.
create or replace function
  public.record_split_saved_shopping_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_shopping_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_shopping_search_status_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_shopping_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_shopping_search_status_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_shopping_search_status_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_shopping_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedShoppingSearchStatusFilterUses',
      public.lifetime_stat(
        'split_saved_shopping_search_status_filter_uses'),
    'splitSavedShoppingSearchStatusFilterUsesToday',
      public.daily_stat(
        'split_saved_shopping_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_shopping_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_shopping_search_status_filter_stats()
  to authenticated;
