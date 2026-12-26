-- Games rematch series best-of-3 (v465 BIG) + Bus copy next buses
-- (v465 SMALL). A challenge and its rematches (game_rematches links)
-- against the same @username in the same game form one chain; only
-- a participant can read their own chains, and the client segments
-- a chain into best-of-3 series (first to two wins, at most three
-- games, then a fresh series). Admin sees counts only, nothing is
-- public. Bus copy records only a count of copies, never the text.
-- Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('games_rematch_series_enabled', 'true'),
  ('bus_copy_next_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_next_copies', 0)
on conflict (stat_key) do nothing;

-- Your own challenge -> rematch chains, oldest game first, each
-- game's result from your side (win/lose/draw, null while open).
create or replace function public.my_game_rematch_series()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    return jsonb_build_object('enabled', false, 'chains', '[]'::jsonb);
  end if;
  if exists (select 1 from public.site_settings
             where key = 'games_rematch_series_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'chains', '[]'::jsonb);
  end if;
  return jsonb_build_object('enabled', true, 'chains', coalesce((
    with recursive mine as (
      select c.id, c.game, c.status, c.winner_id, c.created_at
        from public.game_challenges c
       where c.challenger_id = me or c.opponent_id = me
    ), walk as (
      select m.id, m.id as root_id, 0 as depth
        from mine m
       where m.id not in (select new_challenge_id
                            from public.game_rematches)
      union all
      select n.id, w.root_id, w.depth + 1
        from walk w
        join public.game_rematches r
          on r.source_challenge_id = w.id
        join mine n on n.id = r.new_challenge_id
    )
    select jsonb_agg(chain order by chain_created desc)
      from (
        select w.root_id,
               min(m.created_at) as chain_created,
               jsonb_build_object(
                 'rootId', w.root_id,
                 'game', (select game from mine where id = w.root_id),
                 'games', jsonb_agg(jsonb_build_object(
                   'id', m.id,
                   'status', m.status,
                   'result', case
                     when m.status <> 'completed' then null
                     when m.winner_id = me then 'win'
                     when m.winner_id is not null then 'lose'
                     else 'draw' end)
                   order by w.depth, m.created_at)) as chain
          from walk w
          join mine m on m.id = w.id
         group by w.root_id
      ) chains
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.my_game_rematch_series() from public, anon;
grant execute on function public.my_game_rematch_series()
  to authenticated;

create or replace function public.admin_game_rematch_series_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'seriesChains', (
      select count(*) from public.game_rematches r
       where r.source_challenge_id not in
         (select new_challenge_id from public.game_rematches)),
    'seriesGamesCompleted', (
      select count(*) from public.game_challenges c
       where c.status = 'completed'
         and (c.id in (select source_challenge_id
                         from public.game_rematches)
           or c.id in (select new_challenge_id
                         from public.game_rematches))),
    'seriesGamesOpen', (
      select count(*) from public.game_challenges c
       where c.status in ('pending', 'active')
         and c.id in (select new_challenge_id
                        from public.game_rematches)),
    'seriesPlayers', (
      select count(distinct uid) from (
        select challenger_id as uid from public.game_challenges
         where id in (select source_challenge_id
                        from public.game_rematches)
            or id in (select new_challenge_id
                        from public.game_rematches)
        union
        select opponent_id from public.game_challenges
         where id in (select source_challenge_id
                        from public.game_rematches)
            or id in (select new_challenge_id
                        from public.game_rematches)
      ) players));
end;
$$;
revoke all on function public.admin_game_rematch_series_stats()
  from public, anon;
grant execute on function public.admin_game_rematch_series_stats()
  to authenticated;

create or replace function public.record_bus_copy_next()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'bus_copy_next_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('bus_next_copies');
  perform public.bump_daily_stat('bus_next_copies');
end;
$$;
revoke all on function public.record_bus_copy_next() from public;
grant execute on function public.record_bus_copy_next()
  to anon, authenticated;

create or replace function public.admin_bus_copy_next_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busNextCopies', public.lifetime_stat('bus_next_copies'),
    'busNextCopiesToday', public.daily_stat('bus_next_copies'));
end;
$$;
revoke all on function public.admin_bus_copy_next_stats()
  from public, anon;
grant execute on function public.admin_bus_copy_next_stats()
  to authenticated;

notify pgrst, 'reload schema';
