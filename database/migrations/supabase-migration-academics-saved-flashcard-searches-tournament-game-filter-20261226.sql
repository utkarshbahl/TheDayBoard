-- Academics saved flashcard searches (v657
-- BIG) + Games saved tournament search game
-- filter (v657 SMALL). Saved flashcard
-- searches: a signed-in person keeps their own
-- searches only (a keyword plus an optional
-- subject); the line naming their own
-- flashcards that match, with how many of the
-- matching cards are due, is worked out on
-- open -- nothing about a match is stored and
-- no alerts are sent. Game filter: plain All
-- plus each central tournament game present in
-- your own saved tournament searches, composing
-- with the own-search text; only a count of
-- uses is recorded, never which game. Lifetime
-- counters only grow. Bounds mirror
-- ACADEMICS.flashcards.savedSearches and
-- GAMES.savedTournamentSearches.gameFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_flashcard_searches_enabled',
    'true'),
  ('games_saved_tournament_searches_game_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_flashcard_searches_added', 0),
  ('academics_saved_flashcard_searches_edited', 0),
  ('academics_saved_flashcard_searches_deleted', 0),
  ('academics_saved_flashcard_searches_views', 0),
  ('games_saved_tournament_search_game_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_saved_flashcard_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_saved_flashcard_searches_user_idx
  on public.academics_saved_flashcard_searches
  (user_id, created_at desc);

alter table public.academics_saved_flashcard_searches
  enable row level security;
revoke all on public.academics_saved_flashcard_searches
  from public, anon;
revoke all on public.academics_saved_flashcard_searches
  from authenticated;
grant select on public.academics_saved_flashcard_searches
  to authenticated;
drop policy if exists
  "Own academics saved flashcard searches only"
  on public.academics_saved_flashcard_searches;
create policy
  "Own academics saved flashcard searches only"
  on public.academics_saved_flashcard_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_flashcard_searches') then
    alter publication supabase_realtime
      add table public.academics_saved_flashcard_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_flashcard_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'academics_saved_flashcard_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_flashcard_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_flashcards_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'flashcards_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_flashcards_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off); cards are your own flashcards
-- only (subject, question, due time).
create or replace function
  public.my_academics_saved_flashcard_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_flashcard_searches_enabled();
  v_parent boolean :=
    public.academics_flashcards_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_flashcard_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_flashcard_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_flashcard_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'cards', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id,
            'subject', c.subject,
            'front', c.front,
            'dueAt', c.due_at)
          order by c.created_at desc)
        from public.revision_flashcards c
        where c.user_id = v_me),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_academics_saved_flashcard_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_flashcard_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_academics_saved_flashcard_search(
    p_id uuid,
    p_keyword text,
    p_subject text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .academics_saved_flashcard_searches_enabled()
      or not public.academics_flashcards_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_flashcard_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_saved_flashcard_searches (
      user_id, keyword, subject)
    values (v_me, v_keyword, v_subject)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_flashcard_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_flashcard_searches_added');
  else
    update public.academics_saved_flashcard_searches
    set keyword = v_keyword,
        subject = v_subject,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_flashcard_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_flashcard_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_academics_saved_flashcard_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_academics_saved_flashcard_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_flashcard_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_flashcard_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_flashcard_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_flashcard_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_flashcard_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_flashcard_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_flashcard_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedFlashcardSearchesNow',
      (select count(*)
        from public.academics_saved_flashcard_searches),
    'academicsSavedFlashcardSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_flashcard_searches),
    'academicsSavedFlashcardSearchesAdded',
      public.lifetime_stat(
        'academics_saved_flashcard_searches_added'),
    'academicsSavedFlashcardSearchesAddedToday',
      public.daily_stat(
        'academics_saved_flashcard_searches_added'),
    'academicsSavedFlashcardSearchesEdited',
      public.lifetime_stat(
        'academics_saved_flashcard_searches_edited'),
    'academicsSavedFlashcardSearchesDeleted',
      public.lifetime_stat(
        'academics_saved_flashcard_searches_deleted'),
    'academicsSavedFlashcardSearchViews',
      public.lifetime_stat(
        'academics_saved_flashcard_searches_views'),
    'academicsSavedFlashcardSearchViewsToday',
      public.daily_stat(
        'academics_saved_flashcard_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_flashcard_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_flashcard_search_stats()
  to authenticated;

-- Games saved tournament searches read gains
-- the game filter toggle state (v657 SMALL);
-- otherwise the v656 read is unchanged.
create or replace function
  public.games_saved_tournament_search_game_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_saved_tournament_searches_enabled()
    and public.games_weekly_tournaments_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_saved_tournament_searches_game_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_saved_tournament_search_game_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_games_saved_tournament_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_tournament_searches_enabled();
  v_parent boolean :=
    public.games_weekly_tournaments_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'games_saved_tournament_searches_views');
    perform public.bump_daily_stat(
      'games_saved_tournament_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'gameFilterEnabled', public
      .games_saved_tournament_search_game_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.games_saved_tournament_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'entries', case when v_enabled and v_parent
      then coalesce((
        select jsonb_agg(e.game order by e.game)
        from public.game_tournament_entries e
        where e.user_id = v_me
          and e.week_start =
            public.current_tournament_week()),
        '[]'::jsonb)
      else '[]'::jsonb end);
end;
$$;
revoke all on function
  public.my_games_saved_tournament_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_tournament_searches(boolean)
  to authenticated;

-- Count a game-filter use; never which game.
create or replace function
  public.record_games_saved_tournament_search_game_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .games_saved_tournament_search_game_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_tournament_search_game_filter_uses');
  perform public.bump_daily_stat(
    'games_saved_tournament_search_game_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_saved_tournament_search_game_filter()
  from public, anon;
grant execute on function
  public.record_games_saved_tournament_search_game_filter()
  to authenticated;

create or replace function
  public.admin_games_saved_tournament_search_game_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedTournamentSearchGameFilterUses',
      public.lifetime_stat(
        'games_saved_tournament_search_game_filter_uses'),
    'gamesSavedTournamentSearchGameFilterUsesToday',
      public.daily_stat(
        'games_saved_tournament_search_game_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_saved_tournament_search_game_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_tournament_search_game_filter_stats()
  to authenticated;
