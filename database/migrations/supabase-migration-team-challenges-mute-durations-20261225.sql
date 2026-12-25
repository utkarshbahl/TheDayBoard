-- Games team challenges 2v2 (v407 BIG) + Messages mute durations
-- (v407 SMALL). Team challenges: creator picks a teammate and two
-- opponents by @username for a scored game; once all four accept,
-- each plays once and the combined team totals decide it (reaction:
-- lower total wins). Members only ever see their own challenges.
-- Mute durations: a timed mute carries muted_until and stops
-- silencing alerts when it passes; null is forever, so older mutes
-- keep working unchanged. Lifetime counters only ever grow.
insert into public.site_settings (key, value) values
  ('games_team_challenges_enabled', 'true'),
  ('private_message_mute_durations_enabled', 'true')
on conflict (key) do nothing;

-- Mute durations ------------------------------------------------------
alter table public.direct_conversation_preferences
  add column if not exists muted_until timestamptz;

-- Guard: timed mutes need the durations setting; forever mutes and
-- unmuting always follow the existing mute setting rules.
create or replace function public.guard_direct_conversation_preferences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_archived and (tg_op = 'INSERT' or new.is_archived is distinct from old.is_archived)
     and exists (select 1 from public.site_settings where key='private_message_archive_enabled' and value='false') then
    raise exception 'Conversation archiving is currently disabled.';
  end if;
  if new.is_muted and (tg_op = 'INSERT' or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_enabled' and value='false') then
    raise exception 'Conversation muting is currently disabled.';
  end if;
  if new.is_muted and new.muted_until is not null
     and (tg_op = 'INSERT' or new.muted_until is distinct from old.muted_until
          or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_durations_enabled' and value='false') then
    raise exception 'Mute durations are currently disabled.';
  end if;
  return new;
end;
$$;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_mute_durations', 0),
  ('message_mute_duration:1h', 0),
  ('message_mute_duration:8h', 0),
  ('message_mute_duration:forever', 0),
  ('game_team_challenges', 0),
  ('game_team_challenges_accepted', 0),
  ('game_team_challenge_scores', 0),
  ('game_team_challenges_completed', 0)
on conflict (stat_key) do nothing;

-- Count-only: which length was picked, never which chat.
create or replace function public.record_message_mute_duration(p_choice text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_choice not in ('1h', '8h', 'forever') then
    raise exception 'Choose a mute length';
  end if;
  if exists (select 1 from public.site_settings
      where key = 'private_message_mute_durations_enabled' and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('message_mute_durations');
  perform public.bump_daily_stat('message_mute_durations');
  perform public.bump_lifetime_stat('message_mute_duration:' || p_choice);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_message_mute_duration_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'muteDurationsTotal', public.lifetime_stat('message_mute_durations'),
    'muteDurationsToday', public.daily_stat('message_mute_durations'),
    'muteOneHour', public.lifetime_stat('message_mute_duration:1h'),
    'muteEightHours', public.lifetime_stat('message_mute_duration:8h'),
    'muteForever', public.lifetime_stat('message_mute_duration:forever'),
    'mutedTimedNow', (select count(*) from public.direct_conversation_preferences
      where is_muted and muted_until is not null and muted_until > now()),
    'mutedForeverNow', (select count(*) from public.direct_conversation_preferences
      where is_muted and muted_until is null));
end $$;

-- Team challenges 2v2 -------------------------------------------------
create table if not exists public.game_team_challenges (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game in ('typing','reaction','trivia','memory','merge','snake','mines','word')),
  creator_id uuid not null references public.user_profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending','active','declined','completed','expired','cancelled')),
  winning_team int check (winning_team in (1, 2)),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.game_team_challenge_members (
  challenge_id uuid not null references public.game_team_challenges(id) on delete cascade,
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  team int not null check (team in (1, 2)),
  accepted boolean not null default false,
  score numeric check (score is null or (score >= 0 and score <= 100000000)),
  scored_at timestamptz,
  primary key (challenge_id, user_id)
);
create index if not exists game_team_challenges_status_idx
  on public.game_team_challenges (status, expires_at);
create index if not exists game_team_challenge_members_user_idx
  on public.game_team_challenge_members (user_id, challenge_id);

alter table public.game_team_challenges enable row level security;
alter table public.game_team_challenge_members enable row level security;
revoke all on public.game_team_challenges from public, anon;
revoke all on public.game_team_challenge_members from public, anon;
grant select on public.game_team_challenges to authenticated;
grant select on public.game_team_challenge_members to authenticated;
revoke insert, update, delete on public.game_team_challenges from authenticated;
revoke insert, update, delete on public.game_team_challenge_members from authenticated;
drop policy if exists "Members read team challenges" on public.game_team_challenges;
create policy "Members read team challenges" on public.game_team_challenges
  for select to authenticated
  using (exists (select 1 from public.game_team_challenge_members m
      where m.challenge_id = game_team_challenges.id
        and m.user_id = (select auth.uid()))
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
drop policy if exists "Members read team challenge members" on public.game_team_challenge_members;
create policy "Members read team challenge members" on public.game_team_challenge_members
  for select to authenticated
  using (exists (select 1 from public.game_team_challenge_members mine
      where mine.challenge_id = game_team_challenge_members.challenge_id
        and mine.user_id = (select auth.uid()))
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

do $$
begin
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'game_team_challenges') then
    alter publication supabase_realtime add table public.game_team_challenges;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'game_team_challenge_members') then
    alter publication supabase_realtime add table public.game_team_challenge_members;
  end if;
end $$;

create or replace function public.team_challenges_enabled()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_team_challenges_enabled' and value = 'false');
$$;
revoke all on function public.team_challenges_enabled() from public, anon, authenticated;

create or replace function public.expire_team_challenges()
returns void language sql security definer set search_path = '' as $$
  update public.game_team_challenges
     set status = 'expired', updated_at = now()
   where status in ('pending', 'active') and expires_at <= now()
$$;
revoke all on function public.expire_team_challenges() from public, anon, authenticated;

create or replace function public.team_challenge_json(c public.game_team_challenges)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'game', c.game, 'creator_id', c.creator_id,
    'status', c.status, 'winning_team', c.winning_team,
    'expires_at', c.expires_at, 'completed_at', c.completed_at,
    'created_at', c.created_at, 'updated_at', c.updated_at,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
          'user_id', m.user_id,
          'username', '@' || p.username,
          'team', m.team, 'accepted', m.accepted, 'score', m.score)
        order by m.team, m.user_id)
      from public.game_team_challenge_members m
      join public.user_profiles p on p.id = m.user_id
      where m.challenge_id = c.id), '[]'::jsonb))
$$;
revoke all on function public.team_challenge_json(public.game_team_challenges)
  from public, anon, authenticated;

create or replace function public.create_team_challenge(
  p_game text, p_teammate_username text,
  p_opponent_one_username text, p_opponent_two_username text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  teammate uuid; opponent_one uuid; opponent_two uuid;
  created public.game_team_challenges;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.team_challenges_enabled() then
    raise exception 'Team challenges are currently unavailable';
  end if;
  if p_game not in ('typing','reaction','trivia','memory','merge','snake','mines','word') then
    raise exception 'Choose a scored game';
  end if;
  select id into teammate from public.user_profiles
   where lower(username) = lower(regexp_replace(trim(coalesce(p_teammate_username, '')), '^@', ''))
     and is_active and nullif(trim(username), '') is not null;
  select id into opponent_one from public.user_profiles
   where lower(username) = lower(regexp_replace(trim(coalesce(p_opponent_one_username, '')), '^@', ''))
     and is_active and nullif(trim(username), '') is not null;
  select id into opponent_two from public.user_profiles
   where lower(username) = lower(regexp_replace(trim(coalesce(p_opponent_two_username, '')), '^@', ''))
     and is_active and nullif(trim(username), '') is not null;
  if teammate is null or opponent_one is null or opponent_two is null then
    raise exception 'One of those @usernames was not found';
  end if;
  if me in (teammate, opponent_one, opponent_two)
     or teammate in (opponent_one, opponent_two)
     or opponent_one = opponent_two then
    raise exception 'Pick three different people, none of them you';
  end if;
  perform public.expire_team_challenges();
  if exists (
    select 1 from public.game_team_challenges c
    where c.status in ('pending', 'active') and c.game = p_game
      and (select count(*) from public.game_team_challenge_members m
           where m.challenge_id = c.id
             and m.user_id in (me, teammate, opponent_one, opponent_two)) = 4
  ) then
    raise exception 'A team challenge for this game is already open with these four players';
  end if;
  insert into public.game_team_challenges (game, creator_id)
  values (p_game, me) returning * into created;
  insert into public.game_team_challenge_members
    (challenge_id, user_id, team, accepted) values
    (created.id, me, 1, true),
    (created.id, teammate, 1, false),
    (created.id, opponent_one, 2, false),
    (created.id, opponent_two, 2, false);
  perform public.bump_lifetime_stat('game_team_challenges');
  perform public.bump_daily_stat('game_team_challenges');
  perform public.bump_lifetime_stat('game_team_challenges:' || p_game);
  return public.team_challenge_json(created);
end $$;

create or replace function public.respond_team_challenge(
  p_challenge_id uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.game_team_challenges;
  mine public.game_team_challenge_members;
begin
  if me is null then raise exception 'Sign in required'; end if;
  perform public.expire_team_challenges();
  select * into c from public.game_team_challenges
   where id = p_challenge_id for update;
  if c.id is null then raise exception 'Team challenge not found'; end if;
  select * into mine from public.game_team_challenge_members
   where challenge_id = c.id and user_id = me;
  if mine.user_id is null then
    raise exception 'You are not in this team challenge';
  end if;
  if c.status <> 'pending' then return public.team_challenge_json(c); end if;
  if p_accept then
    if not public.team_challenges_enabled() then
      raise exception 'Team challenges are currently unavailable';
    end if;
    if not mine.accepted then
      update public.game_team_challenge_members set accepted = true
       where challenge_id = c.id and user_id = me;
      perform public.bump_lifetime_stat('game_team_challenges_accepted');
      perform public.bump_daily_stat('game_team_challenges_accepted');
    end if;
    if not exists (select 1 from public.game_team_challenge_members
        where challenge_id = c.id and not accepted) then
      update public.game_team_challenges
         set status = 'active',
             expires_at = now() + interval '24 hours',
             updated_at = now()
       where id = c.id returning * into c;
    end if;
  elsif me = c.creator_id then
    update public.game_team_challenges
       set status = 'cancelled', updated_at = now()
     where id = c.id returning * into c;
  else
    update public.game_team_challenges
       set status = 'declined', updated_at = now()
     where id = c.id returning * into c;
  end if;
  return public.team_challenge_json(c);
end $$;

create or replace function public.submit_team_challenge_score(
  p_challenge_id uuid, p_score numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.game_team_challenges;
  mine public.game_team_challenge_members;
  team_one numeric; team_two numeric;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if p_score is null or p_score < 0 or p_score > 100000000 then
    raise exception 'Invalid score';
  end if;
  perform public.expire_team_challenges();
  select * into c from public.game_team_challenges
   where id = p_challenge_id for update;
  if c.id is null then raise exception 'Team challenge not found'; end if;
  select * into mine from public.game_team_challenge_members
   where challenge_id = c.id and user_id = me;
  if mine.user_id is null then
    raise exception 'You are not in this team challenge';
  end if;
  if c.status = 'completed' then return public.team_challenge_json(c); end if;
  if c.status <> 'active' then
    raise exception 'Team challenge is not live yet';
  end if;
  if mine.score is null then
    update public.game_team_challenge_members
       set score = p_score, scored_at = now()
     where challenge_id = c.id and user_id = me;
    perform public.bump_lifetime_stat('game_team_challenge_scores');
    perform public.bump_daily_stat('game_team_challenge_scores');
  end if;
  if not exists (select 1 from public.game_team_challenge_members
      where challenge_id = c.id and score is null) then
    select coalesce(sum(score) filter (where team = 1), 0),
           coalesce(sum(score) filter (where team = 2), 0)
      into team_one, team_two
      from public.game_team_challenge_members
     where challenge_id = c.id;
    update public.game_team_challenges
       set status = 'completed', completed_at = now(), updated_at = now(),
           winning_team = case
             when team_one = team_two then null
             when c.game = 'reaction' and team_one < team_two then 1
             when c.game = 'reaction' then 2
             when team_one > team_two then 1
             else 2 end
     where id = c.id returning * into c;
    perform public.bump_lifetime_stat('game_team_challenges_completed');
    perform public.bump_daily_stat('game_team_challenges_completed');
  end if;
  return public.team_challenge_json(c);
end $$;

create or replace function public.list_team_challenges()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  perform public.expire_team_challenges();
  return coalesce((
    select jsonb_agg(public.team_challenge_json(c) order by c.created_at desc)
    from public.game_team_challenges c
    where exists (select 1 from public.game_team_challenge_members m
      where m.challenge_id = c.id and m.user_id = auth.uid())), '[]'::jsonb);
end $$;

create or replace function public.admin_game_team_challenge_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'teamCreated', public.lifetime_stat('game_team_challenges'),
    'teamCreatedToday', public.daily_stat('game_team_challenges'),
    'teamAccepted', public.lifetime_stat('game_team_challenges_accepted'),
    'teamScores', public.lifetime_stat('game_team_challenge_scores'),
    'teamCompleted', public.lifetime_stat('game_team_challenges_completed'),
    'teamCompletedToday', public.daily_stat('game_team_challenges_completed'),
    'teamPendingNow', (select count(*) from public.game_team_challenges
      where status = 'pending' and expires_at > now()),
    'teamActiveNow', (select count(*) from public.game_team_challenges
      where status = 'active' and expires_at > now()));
end $$;

revoke all on function
  public.record_message_mute_duration(text),
  public.admin_message_mute_duration_stats(),
  public.create_team_challenge(text, text, text, text),
  public.respond_team_challenge(uuid, boolean),
  public.submit_team_challenge_score(uuid, numeric),
  public.list_team_challenges(),
  public.admin_game_team_challenge_stats()
  from public, anon;
grant execute on function
  public.record_message_mute_duration(text),
  public.admin_message_mute_duration_stats(),
  public.create_team_challenge(text, text, text, text),
  public.respond_team_challenge(uuid, boolean),
  public.submit_team_challenge_score(uuid, numeric),
  public.list_team_challenges(),
  public.admin_game_team_challenge_stats()
  to authenticated;
notify pgrst, 'reload schema';
