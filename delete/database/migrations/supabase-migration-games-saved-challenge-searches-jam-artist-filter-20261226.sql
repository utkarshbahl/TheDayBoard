-- Games saved challenge searches (v639 BIG) +
-- Jam saved song search artist filter
-- (v639 SMALL).
-- Saved challenge searches: a signed-in person
-- keeps their own searches only (a keyword plus
-- an optional central challenge game); the line
-- naming challenges from their own challenge
-- history that match is worked out on open from
-- their own history, nothing about a match is
-- stored and no alerts are sent. Artist filter:
-- plain All plus each artist present in your own
-- saved song searches, composing with the
-- own-search text; only a count of uses is
-- recorded, never which artist. Lifetime
-- counters only grow. Bounds mirror
-- GAMES.savedChallengeSearches and
-- LISTENING.savedSongSearches.artistFilter.

insert into public.site_settings (key, value) values
  ('games_saved_challenge_searches_enabled', 'true'),
  ('jam_saved_song_searches_artist_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('games_saved_challenge_searches_added', 0),
  ('games_saved_challenge_searches_edited', 0),
  ('games_saved_challenge_searches_deleted', 0),
  ('games_saved_challenge_searches_views', 0),
  ('jam_saved_song_search_artist_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.games_saved_challenge_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  game text not null default ''
    check (game in ('', 'typing', 'reaction',
      'trivia', 'memory', 'merge', 'snake',
      'mines', 'word')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  games_saved_challenge_searches_user_idx
  on public.games_saved_challenge_searches
  (user_id, created_at desc);

alter table public.games_saved_challenge_searches
  enable row level security;
revoke all on public.games_saved_challenge_searches
  from public, anon;
revoke all on public.games_saved_challenge_searches
  from authenticated;
grant select on public.games_saved_challenge_searches
  to authenticated;
drop policy if exists "Own games saved challenge searches only"
  on public.games_saved_challenge_searches;
create policy "Own games saved challenge searches only"
  on public.games_saved_challenge_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'games_saved_challenge_searches') then
    alter publication supabase_realtime
      add table public.games_saved_challenge_searches;
  end if;
end $$;

create or replace function
  public.games_saved_challenge_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_saved_challenge_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_saved_challenge_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_games_saved_challenge_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_saved_challenge_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'games_saved_challenge_searches_views');
    perform public.bump_daily_stat(
      'games_saved_challenge_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'game', s.game,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.games_saved_challenge_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_saved_challenge_searches(boolean)
  from public, anon;
grant execute on function
  public.my_games_saved_challenge_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_games_saved_challenge_search(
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
  if not public.games_saved_challenge_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_game not in ('', 'typing', 'reaction',
        'trivia', 'memory', 'merge', 'snake',
        'mines', 'word') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.games_saved_challenge_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.games_saved_challenge_searches (
      user_id, keyword, game)
    values (v_me, v_keyword, v_game)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'games_saved_challenge_searches_added');
    perform public.bump_daily_stat(
      'games_saved_challenge_searches_added');
  else
    update public.games_saved_challenge_searches
    set keyword = v_keyword,
        game = v_game,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'games_saved_challenge_searches_edited');
    perform public.bump_daily_stat(
      'games_saved_challenge_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_games_saved_challenge_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_games_saved_challenge_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_games_saved_challenge_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.games_saved_challenge_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'games_saved_challenge_searches_deleted');
  perform public.bump_daily_stat(
    'games_saved_challenge_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_games_saved_challenge_search(uuid)
  from public, anon;
grant execute on function
  public.delete_games_saved_challenge_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_games_saved_challenge_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesSavedChallengeSearchesNow', (select count(*)
      from public.games_saved_challenge_searches),
    'gamesSavedChallengeSearchPeopleNow',
      (select count(distinct user_id)
        from public.games_saved_challenge_searches),
    'gamesSavedChallengeSearchesAdded',
      public.lifetime_stat(
        'games_saved_challenge_searches_added'),
    'gamesSavedChallengeSearchesAddedToday',
      public.daily_stat(
        'games_saved_challenge_searches_added'),
    'gamesSavedChallengeSearchesEdited',
      public.lifetime_stat(
        'games_saved_challenge_searches_edited'),
    'gamesSavedChallengeSearchesDeleted',
      public.lifetime_stat(
        'games_saved_challenge_searches_deleted'),
    'gamesSavedChallengeSearchViews',
      public.lifetime_stat(
        'games_saved_challenge_searches_views'),
    'gamesSavedChallengeSearchViewsToday',
      public.daily_stat(
        'games_saved_challenge_searches_views'));
end;
$$;
revoke all on function
  public.admin_games_saved_challenge_search_stats()
  from public, anon;
grant execute on function
  public.admin_games_saved_challenge_search_stats()
  to authenticated;

-- Jam saved song searches read gains the
-- artist filter toggle state (v639 SMALL); otherwise
-- the v638 read is unchanged.
create or replace function
  public.jam_saved_song_search_artist_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_saved_song_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'jam_saved_song_searches_artist_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.jam_saved_song_search_artist_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_jam_saved_song_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_saved_song_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'jam_saved_song_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_song_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'artistFilterEnabled', public
      .jam_saved_song_search_artist_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'artist', s.artist,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_song_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_song_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_song_searches(boolean)
  to authenticated;

-- Count an artist-filter use; never which
-- artist.
create or replace function
  public.record_jam_saved_song_search_artist_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .jam_saved_song_search_artist_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_song_search_artist_filter_uses');
  perform public.bump_daily_stat(
    'jam_saved_song_search_artist_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_saved_song_search_artist_filter()
  from public, anon;
grant execute on function
  public.record_jam_saved_song_search_artist_filter()
  to authenticated;

create or replace function
  public.admin_jam_saved_song_search_artist_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedSongSearchArtistFilterUses',
      public.lifetime_stat(
        'jam_saved_song_search_artist_filter_uses'),
    'jamSavedSongSearchArtistFilterUsesToday',
      public.daily_stat(
        'jam_saved_song_search_artist_filter_uses'));
end;
$$;
revoke all on function
  public.admin_jam_saved_song_search_artist_filter_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_song_search_artist_filter_stats()
  to authenticated;
