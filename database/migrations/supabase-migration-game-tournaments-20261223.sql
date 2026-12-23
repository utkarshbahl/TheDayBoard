-- Weekly game tournaments (v370).
-- One tournament per scored game per week (Monday-Sunday, IST). Entering
-- is one row per person per game per week; the leaderboard ranks entrants
-- by their best actual game score that week from game_events, so no
-- separate score submission exists. Blind Stop is same-phone multiplayer
-- with no single-player score, so it is not a tournament game (same eight
-- games as live challenges).

insert into public.site_settings (key, value) values
  ('games_tournaments_enabled', 'true')
on conflict (key) do nothing;

-- Current tournament week: Monday of this week in IST.
create or replace function public.current_tournament_week()
returns date
language sql
stable
set search_path = public
as $$
  select date_trunc('week', now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.current_tournament_week() from public, anon;
grant execute on function public.current_tournament_week() to authenticated;

create table if not exists public.game_tournament_entries (
  id uuid primary key default gen_random_uuid(),
  week_start date not null,
  game text not null check (game in ('typing', 'reaction', 'word', 'trivia',
    'memory', 'merge', 'snake', 'mines')),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (week_start, game, user_id)
);
create index if not exists game_tournament_entries_week_game_idx
  on public.game_tournament_entries (week_start, game, created_at);

alter table public.game_tournament_entries enable row level security;
grant select, insert, delete on public.game_tournament_entries to authenticated;

drop policy if exists "Players see their own tournament entries"
  on public.game_tournament_entries;
create policy "Players see their own tournament entries"
  on public.game_tournament_entries for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Players enter this week's tournament as themselves"
  on public.game_tournament_entries;
create policy "Players enter this week's tournament as themselves"
  on public.game_tournament_entries for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and week_start = public.current_tournament_week()
    and not exists (select 1 from public.site_settings
                    where key = 'games_tournaments_enabled' and value = 'false')
  );
drop policy if exists "Players withdraw their own current entry"
  on public.game_tournament_entries;
create policy "Players withdraw their own current entry"
  on public.game_tournament_entries for delete to authenticated
  using (
    user_id = (select auth.uid())
    and week_start = public.current_tournament_week()
  );

-- Lifetime entry total: bumped on every entry, never decremented when an
-- entry is withdrawn or an account is deleted.
create or replace function public.record_tournament_entry_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.bump_lifetime_stat('game_tournament_entries');
  return new;
end;
$$;
revoke all on function public.record_tournament_entry_event()
  from public, anon, authenticated;

drop trigger if exists game_tournament_entries_event
  on public.game_tournament_entries;
create trigger game_tournament_entries_event
  after insert on public.game_tournament_entries
  for each row execute function public.record_tournament_entry_event();

-- Leaderboard for one game this week. Entrants rank by best score from
-- their real game plays this week (reaction: lowest ms wins; every other
-- game: highest score wins). Entrants with no score yet sit below scored
-- entrants. Paginated with a total so every entrant is reachable.
create or replace function public.game_tournament_leaderboard(
  p_game text,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_week date := public.current_tournament_week();
  v_from timestamptz := (v_week::timestamp at time zone 'Asia/Kolkata');
  v_to timestamptz := ((v_week + 7)::timestamp at time zone 'Asia/Kolkata');
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 100));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_result jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if p_game not in ('typing', 'reaction', 'word', 'trivia',
                    'memory', 'merge', 'snake', 'mines') then
    raise exception 'Unknown game';
  end if;
  with scored as (
    select
      e.user_id,
      e.created_at as entered_at,
      count(g.id) as plays,
      case when p_game = 'reaction' then min(g.score) else max(g.score) end
        as best_score
    from public.game_tournament_entries e
    left join public.game_events g
      on g.user_id = e.user_id
     and g.game = p_game
     and g.score is not null
     and g.created_at >= v_from
     and g.created_at < v_to
    where e.week_start = v_week and e.game = p_game
    group by e.user_id, e.created_at
  ),
  ranked as (
    select
      s.*,
      row_number() over (
        order by
          (s.best_score is null),
          case when p_game = 'reaction' then s.best_score end asc nulls last,
          case when p_game <> 'reaction' then s.best_score end desc nulls last,
          s.plays desc,
          s.entered_at asc
      ) as rank
    from scored s
  )
  select jsonb_build_object(
    'weekStart', v_week,
    'weekEnd', v_week + 6,
    'game', p_game,
    'total', (select count(*) from ranked),
    'myEntry', (
      select jsonb_build_object(
        'rank', r.rank,
        'bestScore', r.best_score,
        'plays', r.plays
      )
      from ranked r
      where r.user_id = (select auth.uid())
    ),
    'entries', coalesce((
      select jsonb_agg(entry order by entry_rank)
      from (
        select
          r.rank as entry_rank,
          jsonb_build_object(
            'rank', r.rank,
            'username', coalesce(
              (select '@' || p.username from public.user_profiles p
               where p.id = r.user_id and nullif(trim(p.username), '') is not null),
              '@player'),
            'bestScore', r.best_score,
            'plays', r.plays,
            'isYou', r.user_id = (select auth.uid())
          ) as entry
        from ranked r
        order by r.rank
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function public.game_tournament_leaderboard(text, integer, integer)
  from public, anon;
grant execute on function public.game_tournament_leaderboard(text, integer, integer)
  to authenticated;

-- Admin stats: lifetime total never drops when entries are withdrawn.
create or replace function public.admin_game_tournament_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_week date := public.current_tournament_week();
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'tournamentEntriesTotal', public.lifetime_stat('game_tournament_entries'),
    'tournamentEntriesToday', (select count(*)
      from public.game_tournament_entries
      where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'tournamentEntriesThisWeek', (select count(*)
      from public.game_tournament_entries where week_start = v_week),
    'tournamentParticipantsThisWeek', (select count(distinct user_id)
      from public.game_tournament_entries where week_start = v_week),
    'tournamentGamesThisWeek', (select count(distinct game)
      from public.game_tournament_entries where week_start = v_week)
  );
end;
$$;
revoke all on function public.admin_game_tournament_stats() from public, anon;
grant execute on function public.admin_game_tournament_stats() to authenticated;

-- Realtime so a new entry refreshes open tournament panels.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and tablename = 'game_tournament_entries') then
    alter publication supabase_realtime add table public.game_tournament_entries;
  end if;
end $$;
