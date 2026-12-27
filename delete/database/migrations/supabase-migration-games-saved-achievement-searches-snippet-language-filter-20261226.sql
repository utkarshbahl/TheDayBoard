-- Games saved achievement searches (v665 BIG)
-- + Coding saved snippet search language filter
-- (v665 SMALL). Saved achievement searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional game from the
-- central game list the achievement diary
-- uses); the line naming their own diary
-- entries that match (keyword in the title or
-- game name, never the note) is worked out on
-- open from those entries, nothing about a
-- match is stored and no alerts are sent.
-- Language filter: plain All plus each central
-- language present in your own saved snippet
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- language. Lifetime counters only grow. Bounds
-- mirror GAMES.savedAchievementSearches (games
-- central in GAMES.meta) and
-- CODING.snippetVault.savedSearches
-- .languageFilter.

insert into public.site_settings (key, value) values
  ('games_saved_achievement_searches_enabled', 'true'),
  ('coding_saved_snippet_searches_language_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_saved_achievement_searches_added', 0),
  ('games_saved_achievement_searches_edited', 0),
  ('games_saved_achievement_searches_deleted', 0),
  ('games_saved_achievement_searches_views', 0),
  ('coding_saved_snippet_search_language_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.games_saved_achievement_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  game text not null default ''
    check (game in ('', 'typing', 'reaction', 'stop',
      'word', 'trivia', 'memory', 'merge', 'snake',
      'mines')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_saved_achievement_searches_user_idx
  on public.games_saved_achievement_searches
  (user_id, created_at desc);

alter table public.games_saved_achievement_searches
  enable row level security;
revoke all on public.games_saved_achievement_searches
  from public, anon;
revoke all on public.games_saved_achievement_searches
  from authenticated;
grant select on public.games_saved_achievement_searches
  to authenticated;
drop policy if exists
  "Own games saved achievement searches only"
  on public.games_saved_achievement_searches;
create policy
  "Own games saved achievement searches only"
  on public.games_saved_achievement_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_saved_achievement_searches')
  then
    alter publication supabase_realtime add table
      public.games_saved_achievement_searches;
  end if;
end $$;

create or replace function
  public.games_saved_achievement_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_saved_achievement_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_saved_achievement_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_saved_achievement_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_achievement_diary_enabled();
$$;
revoke all on function
  public.games_saved_achievement_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Entries are only the caller's own
-- title/game/date/score (never the note); none
-- while off.
create or replace function
  public.my_games_saved_achievement_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_achievement_searches_enabled();
  v_parent boolean :=
    public.games_saved_achievement_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_achievement_searches_views');
    perform public.bump_daily_stat(
      'games_saved_achievement_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.games_saved_achievement_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'entries', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', e.id,
            'title', e.title,
            'game', e.game,
            'achievedOn', e.achieved_on,
            'score', e.score)
          order by e.achieved_on desc, e.title)
        from public.games_achievement_diary e
        where e.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_games_saved_achievement_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_achievement_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_games_saved_achievement_search(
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
  if not public.games_saved_achievement_searches_enabled()
      or not public
        .games_saved_achievement_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_game not in ('', 'typing', 'reaction',
        'stop', 'word', 'trivia', 'memory', 'merge',
        'snake', 'mines') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_saved_achievement_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.games_saved_achievement_searches (
      user_id, keyword, game)
    values (v_me, v_keyword, v_game)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_saved_achievement_searches_added');
    perform public.bump_daily_stat(
      'games_saved_achievement_searches_added');
  else
    update public.games_saved_achievement_searches
    set keyword = v_keyword,
        game = v_game,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'games_saved_achievement_searches_edited');
    perform public.bump_daily_stat(
      'games_saved_achievement_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_saved_achievement_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_games_saved_achievement_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_games_saved_achievement_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.games_saved_achievement_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_achievement_searches_deleted');
  perform public.bump_daily_stat(
    'games_saved_achievement_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_saved_achievement_search(uuid)
  from public, anon;
grant execute on function
  public.delete_games_saved_achievement_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_games_saved_achievement_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedAchievementSearchesNow',
      (select count(*)
        from public.games_saved_achievement_searches),
    'gamesSavedAchievementSearchPeopleNow',
      (select count(distinct user_id)
        from public.games_saved_achievement_searches),
    'gamesSavedAchievementSearchesAdded',
      public.lifetime_stat(
        'games_saved_achievement_searches_added'),
    'gamesSavedAchievementSearchesAddedToday',
      public.daily_stat(
        'games_saved_achievement_searches_added'),
    'gamesSavedAchievementSearchesEdited',
      public.lifetime_stat(
        'games_saved_achievement_searches_edited'),
    'gamesSavedAchievementSearchesDeleted',
      public.lifetime_stat(
        'games_saved_achievement_searches_deleted'),
    'gamesSavedAchievementSearchViews',
      public.lifetime_stat(
        'games_saved_achievement_searches_views'),
    'gamesSavedAchievementSearchViewsToday',
      public.daily_stat(
        'games_saved_achievement_searches_views'));
end;
$$;
revoke all on function
  public.admin_games_saved_achievement_search_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_achievement_search_stats()
  to authenticated;

create or replace function
  public.coding_saved_snippet_search_language_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_saved_snippet_searches_enabled()
    and public
      .coding_saved_snippet_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_saved_snippet_searches_language_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_saved_snippet_search_language_filter_enabled()
  from public, anon, authenticated;

-- Coding saved snippet searches read gains the
-- language filter toggle state (v665 SMALL);
-- otherwise the v664 read is unchanged.
create or replace function
  public.my_coding_saved_snippet_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.coding_saved_snippet_searches_enabled();
  v_parent boolean :=
    public.coding_saved_snippet_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_snippet_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_snippet_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'languageFilterEnabled', public
      .coding_saved_snippet_search_language_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'language', s.language,
          'topic', s.topic,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_snippet_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'snippets', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id,
            'title', c.title,
            'language', c.language,
            'topic', c.topic)
          order by c.created_at desc, c.title)
        from public.coding_snippets c
        where c.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_coding_saved_snippet_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_snippet_searches(boolean)
  to authenticated;

-- Count a language-filter use; never which
-- language.
create or replace function
  public.record_coding_saved_snippet_search_language_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_saved_snippet_search_language_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_snippet_search_language_filter_uses');
  perform public.bump_daily_stat(
    'coding_saved_snippet_search_language_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_saved_snippet_search_language_filter()
  from public, anon;
grant execute on function
  public.record_coding_saved_snippet_search_language_filter()
  to authenticated;

create or replace function
  public.admin_coding_saved_snippet_search_language_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedSnippetSearchLanguageFilterUses',
      public.lifetime_stat(
        'coding_saved_snippet_search_language_filter_uses'),
    'codingSavedSnippetSearchLanguageFilterUsesToday',
      public.daily_stat(
        'coding_saved_snippet_search_language_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_saved_snippet_search_language_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_snippet_search_language_filter_stats()
  to authenticated;
