-- Games friend challenge league (v528 BIG) + Academics copy
-- subjects summary (v528 SMALL). The league is a season table
-- among the people the caller has challenged: own @username and
-- each opponent, wins/losses/draws overall and per game from
-- completed multiplayer challenges only, current win streak
-- against each opponent, and the last finished game/challenge
-- against them for a Rematch button. Participant-visible only
-- (rows are built solely from challenges the caller took part
-- in), no public aggregate counts; only counts of views,
-- opponents shown and league rematches are recorded, never who
-- or which game. Copy subjects is clipboard-only on the
-- device; only counts of copies and subjects in them are
-- recorded (clamped to the caller's own saved subjects), never
-- subjects or numbers. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('games_challenge_league_enabled', 'true'),
  ('subject_dashboard_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('game_challenge_league_views', 0),
  ('game_challenge_league_opponents_shown', 0),
  ('game_challenge_league_rematches', 0),
  ('subject_dashboard_copies', 0),
  ('subject_dashboard_copy_subjects', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_game_challenge_league()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_opponents jsonb;
  v_me_json jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_multiplayer_enabled',
                           'games_challenge_league_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  with mine as (
    select c.id, c.game, c.status, c.created_at, c.completed_at,
      case when c.challenger_id = v_me then c.opponent_id
           else c.challenger_id end as opponent_id,
      case when c.status <> 'completed' then null
           when c.winner_id = v_me then 'win'
           when c.winner_id is null then 'draw'
           else 'lose' end as result
    from public.game_challenges c
    where c.challenger_id = v_me or c.opponent_id = v_me
  ),
  done as (select * from mine where status = 'completed'),
  ranked as (
    select opponent_id, result,
      row_number() over (partition by opponent_id
        order by coalesce(completed_at, created_at) desc,
                 created_at desc, id desc) as rn
    from done
  ),
  streaks as (
    select opponent_id,
      count(*) filter (where rn < coalesce(
        (select min(r2.rn) from ranked r2
         where r2.opponent_id = ranked.opponent_id
           and r2.result <> 'win'), 2147483647)) as streak
    from ranked group by opponent_id
  ),
  last_done as (
    select distinct on (opponent_id)
      opponent_id, id as last_challenge_id, game as last_game
    from done
    order by opponent_id,
      coalesce(completed_at, created_at) desc, created_at desc,
      id desc
  ),
  per_game as (
    select opponent_id, game,
      count(*) filter (where result = 'win') as wins,
      count(*) filter (where result = 'lose') as losses,
      count(*) filter (where result = 'draw') as draws
    from done group by opponent_id, game
  ),
  per_game_agg as (
    select opponent_id,
      jsonb_agg(jsonb_build_object(
        'game', game, 'wins', wins,
        'losses', losses, 'draws', draws)
        order by game) as games
    from per_game group by opponent_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'username', '@' || p.username,
           'wins', coalesce(d.wins, 0),
           'losses', coalesce(d.losses, 0),
           'draws', coalesce(d.draws, 0),
           'played', coalesce(d.played, 0),
           'streak', coalesce(s.streak, 0),
           'lastGame', ld.last_game,
           'lastChallengeId', ld.last_challenge_id,
           'perGame', coalesce(pg.games, '[]'::jsonb))
         order by coalesce(d.played, 0) desc,
                  coalesce(d.wins, 0) desc, p.username),
         '[]'::jsonb)
    into v_opponents
  from (select distinct opponent_id from mine) opp
  join public.user_profiles p on p.id = opp.opponent_id
  left join (
    select opponent_id,
      count(*) filter (where result = 'win') as wins,
      count(*) filter (where result = 'lose') as losses,
      count(*) filter (where result = 'draw') as draws,
      count(*) as played
    from done group by opponent_id) d
    on d.opponent_id = opp.opponent_id
  left join streaks s on s.opponent_id = opp.opponent_id
  left join last_done ld on ld.opponent_id = opp.opponent_id
  left join per_game_agg pg on pg.opponent_id = opp.opponent_id;

  select jsonb_build_object(
      'username', '@' || p.username,
      'wins', (select count(*) from public.game_challenges
        where status = 'completed' and winner_id = v_me),
      'losses', (select count(*) from public.game_challenges
        where status = 'completed' and winner_id is not null
          and winner_id <> v_me
          and (challenger_id = v_me or opponent_id = v_me)),
      'draws', (select count(*) from public.game_challenges
        where status = 'completed' and winner_id is null
          and (challenger_id = v_me or opponent_id = v_me)))
    into v_me_json
  from public.user_profiles p where p.id = v_me;

  return jsonb_build_object(
    'enabled', true, 'me', v_me_json, 'opponents', v_opponents);
end;
$$;
revoke all on function public.my_game_challenge_league()
  from public, anon;
grant execute on function public.my_game_challenge_league()
  to authenticated;

-- Count-only, once per visit from the client; opponents shown
-- clamped to the caller's real distinct opponents.
create or replace function public.record_game_challenge_league_view(
  p_opponents integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_multiplayer_enabled',
                           'games_challenge_league_enabled')
               and value = 'false') then
    return;
  end if;
  select count(distinct case when challenger_id = v_me
           then opponent_id else challenger_id end)
    into v_real
  from public.game_challenges
  where challenger_id = v_me or opponent_id = v_me;
  perform public.bump_lifetime_stat('game_challenge_league_views');
  perform public.bump_daily_stat('game_challenge_league_views');
  perform public.bump_lifetime_stat(
    'game_challenge_league_opponents_shown',
    least(greatest(coalesce(p_opponents, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_game_challenge_league_view(integer)
  from public, anon;
grant execute on function
  public.record_game_challenge_league_view(integer)
  to authenticated;

-- Count-only: the source challenge must be a completed one the
-- caller took part in; who/game are never recorded.
create or replace function
  public.record_game_challenge_league_rematch(
    p_challenge_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('games_multiplayer_enabled',
                           'games_challenge_league_enabled',
                           'games_rematch_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.game_challenges
                 where id = p_challenge_id
                   and status = 'completed'
                   and (challenger_id = v_me
                        or opponent_id = v_me)) then
    return;
  end if;
  perform public.bump_lifetime_stat(
    'game_challenge_league_rematches');
  perform public.bump_daily_stat(
    'game_challenge_league_rematches');
end;
$$;
revoke all on function
  public.record_game_challenge_league_rematch(uuid)
  from public, anon;
grant execute on function
  public.record_game_challenge_league_rematch(uuid)
  to authenticated;

create or replace function public.admin_game_challenge_league_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'challengeLeagueViews',
      public.lifetime_stat('game_challenge_league_views'),
    'challengeLeagueViewsToday',
      public.daily_stat('game_challenge_league_views'),
    'challengeLeagueOpponentsShown',
      public.lifetime_stat(
        'game_challenge_league_opponents_shown'),
    'challengeLeagueRematches',
      public.lifetime_stat('game_challenge_league_rematches'),
    'challengeLeagueRematchesToday',
      public.daily_stat('game_challenge_league_rematches'));
end;
$$;
revoke all on function public.admin_game_challenge_league_stats()
  from public, anon;
grant execute on function public.admin_game_challenge_league_stats()
  to authenticated;

-- Count-only: copied subjects never leave the device. The count
-- is clamped to the caller's own distinct saved subjects (the
-- same union the Subjects dashboard shows).
create or replace function public.record_subject_dashboard_copy(
  p_subjects integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('subject_dashboard_enabled',
                           'subject_dashboard_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from (
    select lower(trim(subject)) as k
      from public.attendance_subjects where user_id = v_me
    union
    select lower(trim(subject))
      from public.academics_marks where user_id = v_me
    union
    select lower(trim(subject))
      from public.syllabus_coverage where user_id = v_me
    union
    select lower(trim(subject))
      from public.revision_flashcards where user_id = v_me
    union
    select lower(trim(subject))
      from public.academics_assignments where user_id = v_me
  ) subjects where k <> '';
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('subject_dashboard_copies');
  perform public.bump_daily_stat('subject_dashboard_copies');
  perform public.bump_lifetime_stat(
    'subject_dashboard_copy_subjects',
    least(greatest(coalesce(p_subjects, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_subject_dashboard_copy(integer)
  from public, anon;
grant execute on function
  public.record_subject_dashboard_copy(integer)
  to authenticated;

create or replace function
  public.admin_subject_dashboard_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'subjectDashboardCopies',
      public.lifetime_stat('subject_dashboard_copies'),
    'subjectDashboardCopiesToday',
      public.daily_stat('subject_dashboard_copies'),
    'subjectDashboardCopySubjects',
      public.lifetime_stat('subject_dashboard_copy_subjects'));
end;
$$;
revoke all on function public.admin_subject_dashboard_copy_stats()
  from public, anon;
grant execute on function public.admin_subject_dashboard_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
