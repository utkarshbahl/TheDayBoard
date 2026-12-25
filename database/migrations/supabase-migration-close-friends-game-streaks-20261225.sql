-- Close friends circle + Games daily streaks (v399).
-- Close friends: a private own list (add/remove by exact @username).
-- Nobody can see anyone else's list. A person may switch on
-- close-friends-only visibility: then only people in THEIR circle
-- (plus themselves) see their profile status and online presence.
-- Default off = today's behaviour for everyone. Turning the Admin
-- toggle off hides the feature and ignores the restriction, so
-- status/presence go back to the default; lists stay saved.
-- Streaks: consecutive IST days with a finished game, from
-- game_events. The longest streak ever is stored per person (and
-- per game) and only ever grows, even if old events are cleaned.

insert into public.site_settings (key, value) values
  ('close_friends_enabled', 'true'),
  ('games_streaks_enabled', 'true')
on conflict (key) do nothing;

alter table public.user_profiles
  add column if not exists close_friends_only boolean not null default false;

create table if not exists public.close_friends (
  owner_id uuid not null references auth.users(id) on delete cascade,
  friend_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, friend_id),
  check (owner_id <> friend_id)
);
create index if not exists close_friends_friend_idx
  on public.close_friends (friend_id, owner_id);
alter table public.close_friends enable row level security;
revoke all on public.close_friends from public, anon;
grant select on public.close_friends to authenticated;
revoke insert, update, delete on public.close_friends from authenticated;
drop policy if exists "Own close friends only" on public.close_friends;
create policy "Own close friends only" on public.close_friends
  for select to authenticated
  using (owner_id = (select auth.uid()));

create table if not exists public.close_friend_daily (
  day date primary key,
  added bigint not null default 0 check (added >= 0),
  jam_invites bigint not null default 0 check (jam_invites >= 0),
  call_invites bigint not null default 0 check (call_invites >= 0),
  visibility_on bigint not null default 0 check (visibility_on >= 0)
);
alter table public.close_friend_daily enable row level security;
revoke all on public.close_friend_daily from public, anon, authenticated;

create table if not exists public.game_streak_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  game text not null check (char_length(game) between 1 and 40),
  longest_streak integer not null default 0 check (longest_streak >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);
alter table public.game_streak_records enable row level security;
revoke all on public.game_streak_records from public, anon;
grant select on public.game_streak_records to authenticated;
revoke insert, update, delete on public.game_streak_records from authenticated;
drop policy if exists "Own game streak records only"
  on public.game_streak_records;
create policy "Own game streak records only"
  on public.game_streak_records
  for select to authenticated
  using (user_id = (select auth.uid()));

insert into public.lifetime_stat_counters (stat_key, total) values
  ('close_friends_added', 0),
  ('close_friend_jam_invites', 0),
  ('close_friend_call_invites', 0),
  ('close_friends_only_enabled', 0)
on conflict (stat_key) do nothing;

create or replace function public.close_friends_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'close_friends_enabled' and value = 'false');
$$;
revoke all on function public.close_friends_enabled()
  from public, anon, authenticated;

create or replace function public.games_streaks_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_streaks_enabled' and value = 'false');
$$;
revoke all on function public.games_streaks_enabled()
  from public, anon, authenticated;

-- May the caller see this person's status / online presence?
-- Yes when: it is themselves, the feature is off (default behaviour),
-- they never switched close-friends-only on, or the caller is in
-- their circle. Security definer so the presence RLS policy can ask
-- without exposing anyone's list.
create or replace function public.close_friends_can_see(p_owner uuid)
returns boolean language sql stable security definer
set search_path = public as $$
  select (select auth.uid()) is not null and (
    p_owner = (select auth.uid())
    or not public.close_friends_enabled()
    or not exists (select 1 from public.user_profiles p
                   where p.id = p_owner and p.close_friends_only)
    or exists (select 1 from public.close_friends cf
               where cf.owner_id = p_owner
                 and cf.friend_id = (select auth.uid()))
  );
$$;
revoke all on function public.close_friends_can_see(uuid) from public, anon;
grant execute on function public.close_friends_can_see(uuid)
  to authenticated;

-- Online presence: same read as before, except a close-friends-only
-- person's row is invisible outside their circle (realtime respects
-- RLS too, so no live updates leak either). Heartbeat writes and
-- the Admin online list are untouched.
drop policy if exists "presence read authenticated" on public.user_presence;
create policy "presence read authenticated" on public.user_presence
  for select to authenticated
  using (public.close_friends_can_see(user_id));

-- Profile status: same RPC, plus the circle filter.
create or replace function public.profile_statuses(p_user_ids uuid[])
returns table (id uuid, status_emoji text, status_text text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_status_enabled' and value = 'false') then
    return;
  end if;
  return query
  select p.id, p.status_emoji, p.status_text
  from public.user_profiles p
  where p.id = any(coalesce(p_user_ids, array[]::uuid[]))
    and (p.status_emoji is not null or p.status_text is not null)
    and public.close_friends_can_see(p.id);
end;
$$;
revoke all on function public.profile_statuses(uuid[]) from public, anon;
grant execute on function public.profile_statuses(uuid[]) to authenticated;

-- Guard: switching close-friends-only ON is blocked while the Admin
-- toggle is off (switching it off always works). This extends the
-- v371 status guard; status behaviour is unchanged.
create or replace function public.guard_profile_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed boolean;
begin
  new.status_emoji := nullif(trim(coalesce(new.status_emoji, '')), '');
  new.status_text := nullif(
    trim(regexp_replace(coalesce(new.status_text, ''), '\s+', ' ', 'g')), '');
  if tg_op = 'INSERT' then
    v_changed := new.status_emoji is not null or new.status_text is not null;
  else
    v_changed := new.status_emoji is distinct from old.status_emoji
      or new.status_text is distinct from old.status_text;
  end if;
  if v_changed then
    if (new.status_emoji is not null or new.status_text is not null)
       and current_user = 'authenticated'
       and exists (select 1 from public.site_settings
                   where key = 'profile_status_enabled' and value = 'false') then
      raise exception 'Profile status is currently turned off';
    end if;
    new.status_updated_at := now();
  end if;
  if new.close_friends_only
     and (tg_op = 'INSERT' or not old.close_friends_only)
     and current_user = 'authenticated'
     and not public.close_friends_enabled() then
    raise exception 'Close friends is currently turned off';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_status()
  from public, anon, authenticated;

-- Lifetime count of switching close-friends-only on (never drops
-- when switched back off or the account is deleted).
create or replace function public.record_close_friends_visibility()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.close_friends_only
     and (tg_op = 'INSERT' or not old.close_friends_only) then
    insert into public.close_friend_daily (day, visibility_on)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set visibility_on = public.close_friend_daily.visibility_on + 1;
    perform public.bump_lifetime_stat('close_friends_only_enabled');
  end if;
  return new;
end;
$$;
revoke all on function public.record_close_friends_visibility()
  from public, anon, authenticated;
drop trigger if exists user_profiles_close_friends_event
  on public.user_profiles;
create trigger user_profiles_close_friends_event
  after insert or update on public.user_profiles
  for each row execute function public.record_close_friends_visibility();

create or replace function public.my_close_friends()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_only boolean;
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  select close_friends_only into v_only from public.user_profiles
  where id = (select auth.uid());
  return jsonb_build_object(
    'enabled', public.close_friends_enabled(),
    'closeFriendsOnly', coalesce(v_only, false),
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
        'friendId', cf.friend_id,
        'username', p.username,
        'displayName', p.display_name,
        'avatarUrl', p.avatar_url,
        'addedAt', cf.created_at) order by cf.created_at)
      from public.close_friends cf
      join public.user_profiles p on p.id = cf.friend_id
      where cf.owner_id = (select auth.uid())), '[]'::jsonb));
end; $$;
revoke all on function public.my_close_friends() from public, anon;
grant execute on function public.my_close_friends() to authenticated;

create or replace function public.add_close_friend(p_username text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_name text := lower(btrim(regexp_replace(coalesce(p_username, ''),
    '^@+', '')));
  v_friend public.user_profiles%rowtype;
  v_inserted integer;
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.close_friends_enabled() then
    raise exception 'Close friends is currently turned off'; end if;
  select * into v_friend from public.user_profiles
  where lower(username) = v_name and coalesce(is_discoverable, true);
  if v_friend.id is null then
    raise exception 'No discoverable profile found for that @username';
  end if;
  if v_friend.id = (select auth.uid()) then
    raise exception 'You cannot add yourself';
  end if;
  insert into public.close_friends (owner_id, friend_id)
  values ((select auth.uid()), v_friend.id)
  on conflict (owner_id, friend_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 then
    insert into public.close_friend_daily (day, added)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set added = public.close_friend_daily.added + 1;
    perform public.bump_lifetime_stat('close_friends_added');
  end if;
  return jsonb_build_object(
    'friendId', v_friend.id, 'username', v_friend.username,
    'displayName', v_friend.display_name,
    'avatarUrl', v_friend.avatar_url, 'already', v_inserted = 0);
end; $$;
revoke all on function public.add_close_friend(text) from public, anon;
grant execute on function public.add_close_friend(text) to authenticated;

-- Removing always works, even while the feature is turned off.
create or replace function public.remove_close_friend(p_friend_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  delete from public.close_friends
  where owner_id = (select auth.uid()) and friend_id = p_friend_id;
  if not found then raise exception 'That person is not in your circle'; end if;
end; $$;
revoke all on function public.remove_close_friend(uuid) from public, anon;
grant execute on function public.remove_close_friend(uuid) to authenticated;

create or replace function public.set_close_friends_visibility(
  p_close_friends_only boolean)
returns boolean language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if coalesce(p_close_friends_only, false)
     and not public.close_friends_enabled() then
    raise exception 'Close friends is currently turned off'; end if;
  insert into public.user_profiles (id, email, close_friends_only)
  select (select auth.uid()), email, coalesce(p_close_friends_only, false)
  from auth.users where id = (select auth.uid())
  on conflict (id) do update
    set close_friends_only = excluded.close_friends_only;
  return coalesce(p_close_friends_only, false);
end; $$;
revoke all on function public.set_close_friends_visibility(boolean)
  from public, anon;
grant execute on function public.set_close_friends_visibility(boolean)
  to authenticated;

-- Quick invites from the circle reuse the existing paths (a direct
-- message with the Jam room link; the existing direct call). This
-- only counts them, and only for someone in your own circle.
create or replace function public.record_close_friend_invite(
  p_friend_id uuid, p_kind text)
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.close_friends_enabled() then
    raise exception 'Close friends is currently turned off'; end if;
  if p_kind not in ('jam', 'call') then
    raise exception 'Unknown invite kind'; end if;
  if not exists (select 1 from public.close_friends
                 where owner_id = (select auth.uid())
                   and friend_id = p_friend_id) then
    raise exception 'That person is not in your circle'; end if;
  insert into public.close_friend_daily (day, jam_invites, call_invites)
  values ((now() at time zone 'Asia/Kolkata')::date,
    case when p_kind = 'jam' then 1 else 0 end,
    case when p_kind = 'call' then 1 else 0 end)
  on conflict (day) do update set
    jam_invites = public.close_friend_daily.jam_invites
      + case when p_kind = 'jam' then 1 else 0 end,
    call_invites = public.close_friend_daily.call_invites
      + case when p_kind = 'call' then 1 else 0 end;
  perform public.bump_lifetime_stat(
    case when p_kind = 'jam' then 'close_friend_jam_invites'
         else 'close_friend_call_invites' end);
end; $$;
revoke all on function public.record_close_friend_invite(uuid, text)
  from public, anon;
grant execute on function public.record_close_friend_invite(uuid, text)
  to authenticated;

create or replace function public.admin_close_friends_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'circlePeople', (select count(distinct owner_id)
      from public.close_friends),
    'circleMembersNow', (select count(*) from public.close_friends),
    'circleAdded', public.lifetime_stat('close_friends_added'),
    'circleAddedToday', coalesce((select added
      from public.close_friend_daily where day = ist_today), 0),
    'closeFriendsOnlyNow', (select count(*) from public.user_profiles
      where close_friends_only),
    'closeFriendsOnlyEnabled',
      public.lifetime_stat('close_friends_only_enabled'),
    'closeFriendsOnlyToday', coalesce((select visibility_on
      from public.close_friend_daily where day = ist_today), 0),
    'jamInvites', public.lifetime_stat('close_friend_jam_invites'),
    'jamInvitesToday', coalesce((select jam_invites
      from public.close_friend_daily where day = ist_today), 0),
    'callInvites', public.lifetime_stat('close_friend_call_invites'),
    'callInvitesToday', coalesce((select call_invites
      from public.close_friend_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_close_friends_stats() from public, anon;
grant execute on function public.admin_close_friends_stats()
  to authenticated;

-- One person's streak (overall when p_game is null, else one game):
-- current = consecutive IST days ending today/yesterday, longest =
-- best run ever in game_events. Internal helper only.
create or replace function public.game_streak_for(
  p_user uuid, p_game text)
returns table (current_streak integer, longest_streak integer,
  played_today boolean, last_played_day date)
language sql stable security definer
set search_path = public as $$
  with days as (
    select distinct (created_at at time zone 'Asia/Kolkata')::date as day
    from public.game_events
    where user_id = p_user and (p_game is null or game = p_game)
  ), runs as (
    select day,
      day - (row_number() over (order by day))::integer as grp
    from days
  ), grouped as (
    select grp, count(*)::integer as len, max(day) as last_day
    from runs group by grp
  )
  select
    coalesce((select len from grouped
      where last_day = (select max(day) from days)
        and last_day >= (now() at time zone 'Asia/Kolkata')::date - 1), 0),
    coalesce((select max(len) from grouped), 0),
    exists (select 1 from days
      where day = (now() at time zone 'Asia/Kolkata')::date),
    (select max(day) from days);
$$;
revoke all on function public.game_streak_for(uuid, text)
  from public, anon, authenticated;

-- Own streak: overall + per game. Longest is folded into
-- game_streak_records with greatest(), so it never goes down.
create or replace function public.my_game_streak()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_all record;
  v_games jsonb;
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if not public.games_streaks_enabled() then
    raise exception 'Daily streaks are currently turned off'; end if;
  select * into v_all from public.game_streak_for((select auth.uid()), null);
  insert into public.game_streak_records (user_id, game, longest_streak)
  values ((select auth.uid()), 'all', v_all.longest_streak)
  on conflict (user_id, game) do update
    set longest_streak = greatest(
          public.game_streak_records.longest_streak,
          excluded.longest_streak),
        updated_at = now();
  with per_game as (
    select g.game, s.current_streak, s.longest_streak, s.played_today
    from (select distinct game from public.game_events
          where user_id = (select auth.uid())) g
    cross join lateral public.game_streak_for((select auth.uid()), g.game) s
  ), stored as (
    insert into public.game_streak_records (user_id, game, longest_streak)
    select (select auth.uid()), game, longest_streak from per_game
    on conflict (user_id, game) do update
      set longest_streak = greatest(
            public.game_streak_records.longest_streak,
            excluded.longest_streak),
          updated_at = now()
    returning game, longest_streak
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'game', pg.game, 'current', pg.current_streak,
      'longest', st.longest_streak,
      'playedToday', pg.played_today) order by pg.game), '[]'::jsonb)
  into v_games
  from per_game pg join stored st on st.game = pg.game;
  return jsonb_build_object(
    'current', v_all.current_streak,
    'longest', (select longest_streak from public.game_streak_records
      where user_id = (select auth.uid()) and game = 'all'),
    'playedToday', v_all.played_today,
    'lastPlayedDay', v_all.last_played_day,
    'games', v_games);
end; $$;
revoke all on function public.my_game_streak() from public, anon;
grant execute on function public.my_game_streak() to authenticated;

create or replace function public.admin_game_streak_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'streakPlayers', (select count(distinct user_id)
      from public.game_streak_records where game = 'all'
        and longest_streak > 0),
    'playedToday', (select count(distinct user_id)
      from public.game_events
      where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'longestEver', coalesce((select max(longest_streak)
      from public.game_streak_records where game = 'all'), 0),
    'longestGameEver', coalesce((select max(longest_streak)
      from public.game_streak_records where game <> 'all'), 0),
    'streaksTwoPlus', (select count(*) from (
        select distinct user_id from public.game_events) u
      where (select current_streak
             from public.game_streak_for(u.user_id, null)) >= 2),
    'streaksSevenPlus', (select count(*) from (
        select distinct user_id from public.game_events) u
      where (select current_streak
             from public.game_streak_for(u.user_id, null)) >= 7));
end; $$;
revoke all on function public.admin_game_streak_stats() from public, anon;
grant execute on function public.admin_game_streak_stats() to authenticated;

notify pgrst, 'reload schema';
