-- People Jam taste match (v502 BIG) + Split copy goal forecast
-- (v502 SMALL). Taste match is opt-in and mutual: a person only
-- sees people who also opted in and share at least one song from
-- the caller's own Jam history (jam_my_history), ranked by shared
-- songs; only @username, the shared count, its share of the
-- caller's own songs and shared artists from the caller's own
-- history are returned -- never anyone's other songs, and nobody
-- who has not opted in is shown or counted. Blocked people never
-- appear either way; no counts are public. Admin sees counts
-- only, never songs, artists or who matched whom.
-- Forecast copies are clipboard-only on the device; only a count
-- of real copies is recorded, never goals or amounts. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('people_taste_match_enabled', 'true'),
  ('split_goals_forecast_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('people_taste_match_turned_on', 0),
  ('people_taste_match_views', 0),
  ('people_taste_match_with_matches', 0),
  ('split_goals_forecast_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.people_jam_taste_match_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  opt_in boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.people_jam_taste_match_profiles
  enable row level security;
revoke all on public.people_jam_taste_match_profiles
  from public, anon, authenticated;

create or replace function public.people_taste_match_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('people_taste_match_enabled',
                  'jam_my_history_enabled')
      and value = 'false');
$$;
revoke all on function public.people_taste_match_enabled()
  from public, anon, authenticated;

-- Own state plus mutual matches. Matches only when the feature
-- is on, the caller opted in and has Jam history, and the other
-- person also opted in, is discoverable, shares a song and is
-- not blocked either way.
create or replace function public.my_jam_taste_match()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_opt_in boolean := false;
  v_enabled boolean := public.people_taste_match_enabled();
  v_own_songs integer := 0;
  v_own_artists integer := 0;
  v_matches jsonb := '[]'::jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select g.opt_in into v_opt_in
    from public.people_jam_taste_match_profiles g
   where g.user_id = v_me;
  v_opt_in := coalesce(v_opt_in, false);
  select count(distinct coalesce(nullif(h.video_id, ''),
           h.track_url, lower(trim(h.track_title)))),
         count(distinct lower(trim(h.track_subtitle)))
           filter (where nullif(trim(h.track_subtitle), '')
                     is not null)
    into v_own_songs, v_own_artists
    from public.jam_my_history h
   where h.user_id = v_me
     and nullif(trim(h.track_title), '') is not null;
  if v_enabled and v_opt_in and v_own_songs > 0 then
    with mine as (
      select distinct coalesce(nullif(h.video_id, ''), h.track_url,
               lower(trim(h.track_title))) as song_key
        from public.jam_my_history h
       where h.user_id = v_me
         and nullif(trim(h.track_title), '') is not null
    ), my_artists as (
      select lower(trim(h.track_subtitle)) as artist_key,
             trim(max(h.track_subtitle)) as artist,
             count(*) as plays
        from public.jam_my_history h
       where h.user_id = v_me
         and nullif(trim(h.track_subtitle), '') is not null
       group by 1
    ), shared as (
      select g.user_id,
             count(distinct coalesce(nullif(h.video_id, ''),
               h.track_url, lower(trim(h.track_title))))
               as shared_songs
        from public.people_jam_taste_match_profiles g
        join public.jam_my_history h on h.user_id = g.user_id
        join mine on mine.song_key =
          coalesce(nullif(h.video_id, ''), h.track_url,
                   lower(trim(h.track_title)))
       where g.user_id <> v_me and g.opt_in
         and nullif(trim(h.track_title), '') is not null
       group by g.user_id
    )
    select coalesce(jsonb_agg(m order by m.shared_songs desc,
             m.shared_artist_count desc, lower(m.username)),
             '[]'::jsonb)
      into v_matches
      from (
        select p.id as "userId", p.username,
          s.shared_songs,
          round(100.0 * s.shared_songs / v_own_songs)::integer
            as match_pct,
          (select count(*) from my_artists a
            where exists (select 1 from public.jam_my_history h
              where h.user_id = s.user_id
                and lower(trim(h.track_subtitle)) = a.artist_key))
            as shared_artist_count,
          (select coalesce(jsonb_agg(a.artist order by a.plays desc,
                     a.artist), '[]'::jsonb)
             from (select a2.artist, a2.plays from my_artists a2
                    where exists (
                      select 1 from public.jam_my_history h
                       where h.user_id = s.user_id
                         and lower(trim(h.track_subtitle))
                               = a2.artist_key)
                    order by a2.plays desc, a2.artist
                    limit 3) a) as shared_artists
          from shared s
          join public.user_profiles p on p.id = s.user_id
         where p.is_active = true and p.is_discoverable = true
           and p.username is not null
           and not exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_me and b.blocked_id = s.user_id)
                or (b.blocker_id = s.user_id
                    and b.blocked_id = v_me))
      ) m;
    select coalesce(jsonb_agg(jsonb_build_object(
             'userId', x -> 'userId', 'username', x -> 'username',
             'sharedSongs', x -> 'shared_songs',
             'matchPct', x -> 'match_pct',
             'sharedArtists', x -> 'shared_artists')
             order by ord), '[]'::jsonb)
      into v_matches
      from jsonb_array_elements(v_matches) with ordinality as t(x, ord);
    perform public.bump_lifetime_stat('people_taste_match_views');
    perform public.bump_daily_stat('people_taste_match_views');
    if jsonb_array_length(v_matches) > 0 then
      perform public.bump_lifetime_stat(
        'people_taste_match_with_matches');
      perform public.bump_daily_stat(
        'people_taste_match_with_matches');
    end if;
  end if;
  return jsonb_build_object('enabled', v_enabled, 'optIn', v_opt_in,
    'ownSongs', v_own_songs, 'ownArtists', v_own_artists,
    'matches', v_matches);
end; $$;
revoke all on function public.my_jam_taste_match() from public, anon;
grant execute on function public.my_jam_taste_match() to authenticated;

-- Set own opt-in. Turning it off always works; turning it on
-- needs the feature on.
create or replace function public.set_jam_taste_match(p_opt_in boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_opt_in boolean := coalesce(p_opt_in, false);
  v_was boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_opt_in and not public.people_taste_match_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select g.opt_in into v_was
    from public.people_jam_taste_match_profiles g
   where g.user_id = v_me;
  insert into public.people_jam_taste_match_profiles (user_id, opt_in)
  values (v_me, v_opt_in)
  on conflict (user_id) do update
    set opt_in = excluded.opt_in, updated_at = now();
  if v_opt_in and not coalesce(v_was, false) then
    perform public.bump_lifetime_stat('people_taste_match_turned_on');
    perform public.bump_daily_stat('people_taste_match_turned_on');
  end if;
  return public.my_jam_taste_match()
    || jsonb_build_object('ok', true);
end; $$;
revoke all on function public.set_jam_taste_match(boolean)
  from public, anon;
grant execute on function public.set_jam_taste_match(boolean)
  to authenticated;

create or replace function public.admin_people_taste_match_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleTasteMatchOptInNow', (select count(*)
      from public.people_jam_taste_match_profiles g where g.opt_in),
    'peopleTasteMatchTurnedOn',
      public.lifetime_stat('people_taste_match_turned_on'),
    'peopleTasteMatchTurnedOnToday',
      public.daily_stat('people_taste_match_turned_on'),
    'peopleTasteMatchViews',
      public.lifetime_stat('people_taste_match_views'),
    'peopleTasteMatchViewsToday',
      public.daily_stat('people_taste_match_views'),
    'peopleTasteMatchWithMatches',
      public.lifetime_stat('people_taste_match_with_matches'));
end; $$;
revoke all on function public.admin_people_taste_match_stats()
  from public, anon;
grant execute on function public.admin_people_taste_match_stats()
  to authenticated;

-- Same own-only goals as before, plus the forecast copy flag.
create or replace function public.my_split_goals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'split_goals_enabled' and value = 'false'),
    'forecastEnabled', not exists (select 1 from public.site_settings
      where key = 'split_goals_forecast_enabled' and value = 'false'),
    'forecastCopyEnabled', not exists (
      select 1 from public.site_settings
       where key = 'split_goals_forecast_copy_enabled'
         and value = 'false'),
    'goals', coalesce((
      select jsonb_agg(public.split_goal_json(g)
        order by g.created_at)
      from public.split_savings_goals g where g.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_goals() from public, anon;
grant execute on function public.my_split_goals() to authenticated;

-- Copy goal forecast: count only, never goals or amounts.
create or replace function public.record_split_goals_forecast_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_goals_forecast_copy_enabled',
                           'split_goals_forecast_enabled',
                           'split_goals_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_goals_forecast_copies');
  perform public.bump_daily_stat('split_goals_forecast_copies');
end; $$;
revoke all on function public.record_split_goals_forecast_copy()
  from public, anon;
grant execute on function public.record_split_goals_forecast_copy()
  to authenticated;

create or replace function public.admin_split_goals_forecast_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGoalsForecastCopies',
      public.lifetime_stat('split_goals_forecast_copies'),
    'splitGoalsForecastCopiesToday',
      public.daily_stat('split_goals_forecast_copies'));
end; $$;
revoke all on function public.admin_split_goals_forecast_copy_stats()
  from public, anon;
grant execute on function public.admin_split_goals_forecast_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
