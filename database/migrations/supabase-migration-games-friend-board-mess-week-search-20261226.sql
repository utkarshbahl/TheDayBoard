-- Games friend leaderboard (v412 BIG) + Mess week dish search
-- (v412 SMALL). The friend board is private: each person keeps their
-- own list of people chosen by @username, and only they can see the
-- board built from that list (best score per game this Mon-Sun IST
-- week, from real game_events plays). Nobody is notified and nobody
-- else can see who is on a list. Mess search is count-only: the
-- record RPC bumps counters, never the dish searched.

insert into public.site_settings (key, value) values
  ('games_friend_board_enabled', 'true'),
  ('mess_week_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.game_friend_board_members (
  owner_id uuid not null references auth.users(id) on delete cascade,
  friend_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, friend_id),
  check (owner_id <> friend_id)
);
alter table public.game_friend_board_members enable row level security;
revoke all on public.game_friend_board_members
  from public, anon, authenticated;

create table if not exists public.game_friend_board_daily (
  day date primary key,
  adds bigint not null default 0 check (adds >= 0)
);
alter table public.game_friend_board_daily enable row level security;
revoke all on public.game_friend_board_daily
  from public, anon, authenticated;

create table if not exists public.mess_week_search_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.mess_week_search_daily enable row level security;
revoke all on public.mess_week_search_daily
  from public, anon, authenticated;

create or replace function public.add_game_friend_board_member(
  p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(trim(coalesce(p_username, '')),
    '^@', ''));
  v_friend uuid;
  v_username text;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'games_friend_board_enabled'
               and value = 'false') then
    raise exception 'Friend leaderboard is currently turned off';
  end if;
  if v_name = '' then raise exception 'Enter an @username'; end if;
  select p.id, p.username into v_friend, v_username
    from public.user_profiles p
   where lower(p.username) = v_name
   limit 1;
  if v_friend is null then
    raise exception 'No one found with that @username';
  end if;
  if v_friend = v_me then
    raise exception 'You are already on your own board';
  end if;
  if exists (select 1 from public.game_friend_board_members
             where owner_id = v_me and friend_id = v_friend) then
    raise exception 'Already on your board';
  end if;
  if (select count(*) from public.game_friend_board_members
      where owner_id = v_me) >= 30 then
    raise exception 'Your board is full — remove someone first';
  end if;
  insert into public.game_friend_board_members (owner_id, friend_id)
  values (v_me, v_friend);
  insert into public.game_friend_board_daily (day, adds)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set adds = public.game_friend_board_daily.adds + 1;
  perform public.bump_lifetime_stat('game_friend_board_adds');
  return jsonb_build_object('username', '@' || v_username);
end;
$$;
revoke all on function public.add_game_friend_board_member(text)
  from public, anon;
grant execute on function public.add_game_friend_board_member(text)
  to authenticated;

create or replace function public.remove_game_friend_board_member(
  p_username text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(trim(coalesce(p_username, '')),
    '^@', ''));
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.game_friend_board_members m
   using public.user_profiles p
   where m.owner_id = v_me and m.friend_id = p.id
     and lower(p.username) = v_name;
end;
$$;
revoke all on function public.remove_game_friend_board_member(text)
  from public, anon;
grant execute on function public.remove_game_friend_board_member(text)
  to authenticated;

-- My private board for one game this week: me plus my chosen people,
-- ranked by best real score this week (reaction: lowest ms wins).
create or replace function public.my_game_friend_board(p_game text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.current_tournament_week();
  v_from timestamptz := (v_week::timestamp at time zone 'Asia/Kolkata');
  v_to timestamptz := ((v_week + 7)::timestamp at time zone 'Asia/Kolkata');
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if p_game not in ('typing', 'reaction', 'word', 'trivia',
                    'memory', 'merge', 'snake', 'mines') then
    raise exception 'Unknown game';
  end if;
  return (
    with people as (
      select v_me as user_id
      union
      select friend_id from public.game_friend_board_members
       where owner_id = v_me
    ),
    scored as (
      select pe.user_id,
        case when p_game = 'reaction' then min(g.score)
             else max(g.score) end as best_score
      from people pe
      left join public.game_events g
        on g.user_id = pe.user_id and g.game = p_game
       and g.score is not null
       and g.created_at >= v_from and g.created_at < v_to
      group by pe.user_id
    ),
    ranked as (
      select s.*,
        row_number() over (
          order by (s.best_score is null),
            case when p_game = 'reaction' then s.best_score end
              asc nulls last,
            case when p_game <> 'reaction' then s.best_score end
              desc nulls last,
            (s.user_id <> v_me)
        ) as rank
      from scored s
    )
    select jsonb_build_object(
      'weekStart', v_week, 'weekEnd', v_week + 6, 'game', p_game,
      'members', coalesce((
        select jsonb_agg('@' || p.username order by p.username)
          from public.game_friend_board_members m
          join public.user_profiles p on p.id = m.friend_id
         where m.owner_id = v_me
           and nullif(trim(p.username), '') is not null), '[]'::jsonb),
      'entries', coalesce((
        select jsonb_agg(entry order by entry_rank) from (
          select r.rank as entry_rank, jsonb_build_object(
            'rank', r.rank,
            'username', coalesce(
              (select '@' || p.username from public.user_profiles p
                where p.id = r.user_id
                  and nullif(trim(p.username), '') is not null),
              '@player'),
            'bestScore', r.best_score,
            'isYou', r.user_id = v_me) as entry
          from ranked r order by r.rank) page), '[]'::jsonb))
  );
end;
$$;
revoke all on function public.my_game_friend_board(text)
  from public, anon;
grant execute on function public.my_game_friend_board(text)
  to authenticated;

create or replace function public.admin_game_friend_board_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'friendBoardOwners', (select count(distinct owner_id)
      from public.game_friend_board_members),
    'friendBoardMembers', (select count(*)
      from public.game_friend_board_members),
    'friendBoardAdds',
      public.lifetime_stat('game_friend_board_adds'),
    'friendBoardAddsToday', coalesce((select adds
      from public.game_friend_board_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_game_friend_board_stats()
  from public, anon;
grant execute on function public.admin_game_friend_board_stats()
  to authenticated;

create or replace function public.record_mess_week_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'mess_week_search_enabled'
               and value = 'false') then
    raise exception 'Mess week search is currently turned off';
  end if;
  insert into public.mess_week_search_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.mess_week_search_daily.uses + 1;
  perform public.bump_lifetime_stat('mess_week_searches');
end;
$$;
revoke all on function public.record_mess_week_search() from public;
grant execute on function public.record_mess_week_search()
  to anon, authenticated;

create or replace function public.admin_mess_week_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messWeekSearches', public.lifetime_stat('mess_week_searches'),
    'messWeekSearchesToday', coalesce((select uses
      from public.mess_week_search_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_mess_week_search_stats()
  from public, anon;
grant execute on function public.admin_mess_week_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
