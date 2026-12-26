-- Jam followed artists (v628 BIG) + Games
-- achievement diary month filter (v628 SMALL).
-- Followed artists: a signed-in person keeps
-- their own followed artist names only, never
-- public; follow by name or from now playing,
-- search their own list, unfollow, tap to fill
-- the room song search. No follower counts.
-- Month filter: plain All plus the months in
-- your own diary entries, composing with search
-- and the game filter; only a count of uses is
-- recorded, never the month. Lifetime counters
-- only grow. Bounds mirror
-- LISTENING.followedArtists and
-- GAMES.achievementDiary.monthFilter.

insert into public.site_settings (key, value) values
  ('jam_followed_artists_enabled', 'true'),
  ('games_achievement_diary_month_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_followed_artists_followed', 0),
  ('jam_followed_artists_unfollowed', 0),
  ('jam_followed_artists_views', 0),
  ('jam_followed_artists_searches', 0),
  ('games_achievement_diary_month_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.jam_followed_artists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  artist_name text not null
    check (char_length(btrim(artist_name))
      between 1 and 80),
  artist_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, artist_key)
);
create index if not exists jam_followed_artists_user_idx
  on public.jam_followed_artists (user_id, artist_name);

alter table public.jam_followed_artists
  enable row level security;
revoke all on public.jam_followed_artists
  from public, anon;
revoke all on public.jam_followed_artists
  from authenticated;
grant select on public.jam_followed_artists
  to authenticated;
drop policy if exists "Own followed artists only"
  on public.jam_followed_artists;
create policy "Own followed artists only"
  on public.jam_followed_artists
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'jam_followed_artists') then
    alter publication supabase_realtime
      add table public.jam_followed_artists;
  end if;
end $$;

create or replace function
  public.jam_followed_artists_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_followed_artists_enabled'
      and value = 'false');
$$;
revoke all on function
  public.jam_followed_artists_enabled()
  from public, anon, authenticated;

create or replace function
  public.games_achievement_diary_month_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.games_achievement_diary_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'games_achievement_diary_month_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.games_achievement_diary_month_filter_enabled()
  from public, anon, authenticated;

-- Own artists always (so unfollowing works while off).
create or replace function
  public.my_jam_followed_artists(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_followed_artists_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'jam_followed_artists_views');
    perform public.bump_daily_stat(
      'jam_followed_artists_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'artists', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', a.id,
          'artist', a.artist_name,
          'createdAt', a.created_at)
        order by a.artist_name)
      from public.jam_followed_artists a
      where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_followed_artists(boolean)
  from public, anon;
grant execute on function
  public.my_jam_followed_artists(boolean)
  to authenticated;

-- Follow an artist by name (deduped per person).
create or replace function
  public.follow_jam_artist(p_artist text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(regexp_replace(
    coalesce(p_artist, ''), '\s+', ' ', 'g'));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_followed_artists_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 80 then
    return jsonb_build_object('ok', false);
  end if;
  select id into v_id from public.jam_followed_artists
  where user_id = v_me and artist_key = lower(v_name);
  if v_id is not null then
    return jsonb_build_object(
      'ok', true, 'already', true, 'id', v_id);
  end if;
  if (select count(*) from public.jam_followed_artists
      where user_id = v_me) >= 100 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.jam_followed_artists (
    user_id, artist_name, artist_key)
  values (v_me, v_name, lower(v_name))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'jam_followed_artists_followed');
  perform public.bump_daily_stat(
    'jam_followed_artists_followed');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.follow_jam_artist(text)
  from public, anon;
grant execute on function public.follow_jam_artist(text)
  to authenticated;

-- Unfollowing your own artist works while off.
create or replace function
  public.unfollow_jam_artist(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.jam_followed_artists
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own followed artists only';
  end if;
  perform public.bump_lifetime_stat(
    'jam_followed_artists_unfollowed');
  perform public.bump_daily_stat(
    'jam_followed_artists_unfollowed');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.unfollow_jam_artist(uuid)
  from public, anon;
grant execute on function public.unfollow_jam_artist(uuid)
  to authenticated;

-- Count one artist song-search tap; never the name.
create or replace function
  public.record_jam_followed_artist_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.jam_followed_artists_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_followed_artists_searches');
  perform public.bump_daily_stat(
    'jam_followed_artists_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_followed_artist_search()
  from public, anon;
grant execute on function
  public.record_jam_followed_artist_search()
  to authenticated;

-- Count-only stats; never any artist name.
create or replace function
  public.admin_jam_followed_artists_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamFollowedArtistsNow', (select count(*)
      from public.jam_followed_artists),
    'jamFollowedArtistsPeopleNow',
      (select count(distinct user_id)
        from public.jam_followed_artists),
    'jamFollowedArtistsFollowed', public.lifetime_stat(
      'jam_followed_artists_followed'),
    'jamFollowedArtistsFollowedToday',
      public.daily_stat('jam_followed_artists_followed'),
    'jamFollowedArtistsUnfollowed', public.lifetime_stat(
      'jam_followed_artists_unfollowed'),
    'jamFollowedArtistsViews', public.lifetime_stat(
      'jam_followed_artists_views'),
    'jamFollowedArtistsViewsToday',
      public.daily_stat('jam_followed_artists_views'),
    'jamFollowedArtistsSearches', public.lifetime_stat(
      'jam_followed_artists_searches'),
    'jamFollowedArtistsSearchesToday',
      public.daily_stat('jam_followed_artists_searches'));
end;
$$;
revoke all on function
  public.admin_jam_followed_artists_stats()
  from public, anon;
grant execute on function
  public.admin_jam_followed_artists_stats()
  to authenticated;

-- Diary read gains the month-filter toggle state
-- (v628 SMALL); otherwise the v627 read is
-- unchanged.
create or replace function
  public.my_games_achievement_diary(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.games_achievement_diary_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'games_achievement_diary_views');
    perform public.bump_daily_stat(
      'games_achievement_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'monthFilterEnabled',
      public.games_achievement_diary_month_filter_enabled(),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', e.id,
          'game', e.game,
          'title', e.title,
          'achievedOn', e.achieved_on,
          'score', e.score,
          'note', e.note,
          'createdAt', e.created_at)
        order by e.achieved_on desc, e.title)
      from public.games_achievement_diary e
      where e.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_games_achievement_diary(boolean)
  from public, anon;
grant execute on function
  public.my_games_achievement_diary(boolean)
  to authenticated;

-- Count one month-filter use; never the month.
create or replace function
  public.record_games_achievement_diary_month_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.games_achievement_diary_month_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'games_achievement_diary_month_filter_uses');
  perform public.bump_daily_stat(
    'games_achievement_diary_month_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_games_achievement_diary_month_filter()
  from public, anon;
grant execute on function
  public.record_games_achievement_diary_month_filter()
  to authenticated;

create or replace function
  public.admin_games_achievement_diary_month_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesAchievementDiaryMonthFilterUses',
      public.lifetime_stat(
        'games_achievement_diary_month_filter_uses'),
    'gamesAchievementDiaryMonthFilterUsesToday',
      public.daily_stat(
        'games_achievement_diary_month_filter_uses'));
end;
$$;
revoke all on function
  public.admin_games_achievement_diary_month_filter_stats()
  from public, anon;
grant execute on function
  public.admin_games_achievement_diary_month_filter_stats()
  to authenticated;
