-- Games challenge history stats (v427 BIG) + Placements tracker
-- status filter (v427 SMALL). Challenge stats are own-only wins,
-- losses and draws from completed challenges (overall + per game),
-- plain text and private: nobody else sees your record and no
-- counts are public. The tracker filter is on-device over your own
-- list; only a count of uses is recorded, never the status chosen.

insert into public.site_settings (key, value) values
  ('games_challenge_stats_enabled', 'true'),
  ('placements_tracker_filter_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.my_game_challenge_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_challenge_stats_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  return jsonb_build_object(
    'enabled', true,
    'wins', (select count(*) from public.game_challenges
      where status = 'completed' and winner_id = v_me),
    'losses', (select count(*) from public.game_challenges
      where status = 'completed' and winner_id is not null
        and winner_id <> v_me
        and (challenger_id = v_me or opponent_id = v_me)),
    'draws', (select count(*) from public.game_challenges
      where status = 'completed' and winner_id is null
        and (challenger_id = v_me or opponent_id = v_me)),
    'perGame', coalesce((select jsonb_agg(jsonb_build_object(
        'game', g.game, 'wins', g.wins, 'losses', g.losses,
        'draws', g.draws) order by g.game)
      from (select game,
          count(*) filter (where winner_id = v_me) as wins,
          count(*) filter (where winner_id is not null
            and winner_id <> v_me) as losses,
          count(*) filter (where winner_id is null) as draws
        from public.game_challenges
        where status = 'completed'
          and (challenger_id = v_me or opponent_id = v_me)
        group by game) g), '[]'::jsonb));
end;
$$;
revoke all on function public.my_game_challenge_stats() from public, anon;
grant execute on function public.my_game_challenge_stats() to authenticated;

create or replace function public.record_game_challenge_stats_view()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_challenge_stats_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('game_challenge_stats_views');
  perform public.bump_daily_stat('game_challenge_stats_views');
end;
$$;
revoke all on function public.record_game_challenge_stats_view()
  from public, anon;
grant execute on function public.record_game_challenge_stats_view()
  to authenticated;

create or replace function public.admin_game_challenge_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'challengeStatsViews',
      public.lifetime_stat('game_challenge_stats_views'),
    'challengeStatsViewsToday',
      public.daily_stat('game_challenge_stats_views'),
    'challengeStatsPlayers', (select count(distinct uid) from (
      select challenger_id as uid from public.game_challenges
        where status = 'completed'
      union
      select opponent_id from public.game_challenges
        where status = 'completed') people),
    'challengeStatsCompleted', (select count(*)
      from public.game_challenges where status = 'completed'));
end;
$$;
revoke all on function public.admin_game_challenge_stats() from public, anon;
grant execute on function public.admin_game_challenge_stats() to authenticated;

create or replace function public.record_placement_tracker_filter()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_tracker_filter_enabled'
               and value = 'false')
     or exists (select 1 from public.site_settings
             where key = 'placements_tracker_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('placement_tracker_filters');
  perform public.bump_daily_stat('placement_tracker_filters');
end;
$$;
revoke all on function public.record_placement_tracker_filter()
  from public, anon;
grant execute on function public.record_placement_tracker_filter()
  to authenticated;

create or replace function public.admin_placement_tracker_filter_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementTrackerFilters',
      public.lifetime_stat('placement_tracker_filters'),
    'placementTrackerFiltersToday',
      public.daily_stat('placement_tracker_filters'));
end;
$$;
revoke all on function public.admin_placement_tracker_filter_stats()
  from public, anon;
grant execute on function public.admin_placement_tracker_filter_stats()
  to authenticated;
