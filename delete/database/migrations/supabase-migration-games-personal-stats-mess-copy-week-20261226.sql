-- Games personal stats dashboard (v479 BIG) + Mess copy week
-- (v479 SMALL). Stats are own-only: per game your best, plays and
-- last played, plus challenge wins/losses/draws and current +
-- longest win streaks overall and per game. Nobody else sees them
-- and no counts are public; only views/rows shown are counted.
-- Copy week is clipboard text of the whole week; count-only.

insert into public.site_settings (key, value) values
  ('games_personal_stats_enabled', 'true'),
  ('mess_copy_week_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.my_game_personal_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_personal_stats_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  return (
    with plays as (
      select game, count(*)::bigint as plays,
        case when game = 'reaction'
               then min(score) filter (where score is not null and score < 9999)
             when game = 'stop'
               then count(*) filter (where won)::numeric
             else max(score) end as best,
        max(created_at) as last_played
      from public.game_events where user_id = v_me group by game
    ), ordered as (
      select game, winner_id = v_me as won,
        winner_id is null as drew,
        row_number() over (order by coalesce(completed_at, created_at), id) as rn,
        row_number() over (partition by game
          order by coalesce(completed_at, created_at), id) as grn,
        row_number() over (partition by (winner_id = v_me)
          order by coalesce(completed_at, created_at), id) as wrn,
        row_number() over (partition by game, (winner_id = v_me)
          order by coalesce(completed_at, created_at), id) as gwrn
      from public.game_challenges
      where status = 'completed'
        and (challenger_id = v_me or opponent_id = v_me)
    ), record as (
      select game,
        count(*) filter (where won) as wins,
        count(*) filter (where not won and not drew) as losses,
        count(*) filter (where drew) as draws
      from ordered group by game
    ), islands as (
      select won, count(*) as len, max(rn) as last_rn
      from ordered group by won, rn - wrn
    ), game_islands as (
      select game, won, count(*) as len, max(grn) as last_grn
      from ordered group by game, won, grn - gwrn
    ), streaks as (
      select r.game,
        coalesce((select max(len) from game_islands gi
                  where gi.game = r.game and gi.won), 0) as longest,
        coalesce((select len from game_islands gi
                  where gi.game = r.game and gi.won
                    and gi.last_grn = (select max(grn) from ordered o
                                       where o.game = r.game)), 0)
          as current
      from record r
    ), all_games as (
      select game from plays union select game from record
    )
    select jsonb_build_object(
      'enabled', true,
      'totalPlays', coalesce((select sum(plays) from plays), 0),
      'wins', coalesce((select sum(wins) from record), 0),
      'losses', coalesce((select sum(losses) from record), 0),
      'draws', coalesce((select sum(draws) from record), 0),
      'currentWinStreak', coalesce(
        (select len from islands where won
          and last_rn = (select max(rn) from ordered)), 0),
      'longestWinStreak', coalesce(
        (select max(len) from islands where won), 0),
      'games', coalesce((select jsonb_agg(jsonb_build_object(
          'game', a.game,
          'plays', coalesce(p.plays, 0),
          'best', p.best,
          'lastPlayed', p.last_played,
          'wins', coalesce(r.wins, 0),
          'losses', coalesce(r.losses, 0),
          'draws', coalesce(r.draws, 0),
          'currentWinStreak', coalesce(s.current, 0),
          'longestWinStreak', coalesce(s.longest, 0))
          order by coalesce(p.plays, 0) desc, a.game)
        from all_games a
        left join plays p on p.game = a.game
        left join record r on r.game = a.game
        left join streaks s on s.game = a.game), '[]'::jsonb)));
end;
$$;
revoke all on function public.my_game_personal_stats() from public, anon;
grant execute on function public.my_game_personal_stats() to authenticated;

create or replace function public.record_game_personal_stats_view(
  p_rows integer default 0)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_personal_stats_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('game_personal_stats_views');
  perform public.bump_daily_stat('game_personal_stats_views');
  perform public.bump_lifetime_stat('game_personal_stats_rows',
    least(greatest(coalesce(p_rows, 0), 0), 50));
end;
$$;
revoke all on function public.record_game_personal_stats_view(integer)
  from public, anon;
grant execute on function public.record_game_personal_stats_view(integer)
  to authenticated;

create or replace function public.admin_game_personal_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'personalStatsViews',
      public.lifetime_stat('game_personal_stats_views'),
    'personalStatsViewsToday',
      public.daily_stat('game_personal_stats_views'),
    'personalStatsRows',
      public.lifetime_stat('game_personal_stats_rows'),
    'personalStatsPlayers',
      (select count(distinct user_id) from public.game_events));
end;
$$;
revoke all on function public.admin_game_personal_stats() from public, anon;
grant execute on function public.admin_game_personal_stats() to authenticated;

create or replace function public.record_mess_copy_week()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'mess_copy_week_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('mess_week_copies');
  perform public.bump_daily_stat('mess_week_copies');
end;
$$;
revoke all on function public.record_mess_copy_week() from public;
grant execute on function public.record_mess_copy_week()
  to anon, authenticated;

create or replace function public.admin_mess_copy_week_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messWeekCopies', public.lifetime_stat('mess_week_copies'),
    'messWeekCopiesToday', public.daily_stat('mess_week_copies'));
end;
$$;
revoke all on function public.admin_mess_copy_week_stats() from public, anon;
grant execute on function public.admin_mess_copy_week_stats() to authenticated;
