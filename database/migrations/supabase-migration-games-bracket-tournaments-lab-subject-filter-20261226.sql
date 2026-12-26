-- Games bracket tournament manager (v594 BIG) +
-- Academics lab partner subject filter (v594 SMALL).
-- Brackets: an organiser creates a single-elimination
-- bracket for a central scored game (higher score wins)
-- at a central size (4, 8 or 16), invites participants
-- by @username or shares a join code, participants
-- accept or decline, the organiser seeds the accepted
-- players and starts when full or with byes (more than
-- half the places accepted, top seeds get the byes).
-- Each match pair plays the existing seeded game flow
-- (seed = match id) and the score submits itself; only
-- the match player can submit their own score, the game
-- must match the bracket game, the higher score advances
-- server-side, a tie clears both scores for a replay,
-- and the final winner is named. The organiser can
-- cancel. Participant/organiser-only details (RLS + RPC),
-- blocked people cannot be invited or join, @username
-- labels, no public aggregate counts, no ratings, no
-- reminders. Filter: plain All plus the central lab
-- subjects present in active listings over the v593 lab
-- partner panel, composing with Matches/Browse and
-- search; only a count of filter uses is recorded,
-- never which subject. Lifetime counters only grow.
-- Bounds mirror GAMES.bracketTournaments and
-- ACADEMICS.labPartners.subjectFilter.

insert into public.site_settings (key, value) values
  ('games_bracket_tournaments_enabled', 'true'),
  ('academics_lab_partners_subject_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('game_brackets_created', 0),
  ('game_bracket_invites', 0),
  ('game_bracket_joins', 0),
  ('game_bracket_accepts', 0),
  ('game_bracket_declines', 0),
  ('game_bracket_starts', 0),
  ('game_bracket_matches_decided', 0),
  ('game_bracket_scores', 0),
  ('game_bracket_byes', 0),
  ('game_bracket_ties', 0),
  ('game_brackets_completed', 0),
  ('game_brackets_cancelled', 0),
  ('academics_lab_partner_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.game_brackets (
  id uuid primary key default gen_random_uuid(),
  organiser_id uuid not null
    references public.user_profiles (id) on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 80),
  game text not null check (game in (
    'typing', 'trivia', 'memory', 'merge', 'snake',
    'mines', 'word')),
  size integer not null check (size in (4, 8, 16)),
  join_code text not null unique
    check (join_code ~ '^[A-Z0-9]{6}$'),
  status text not null default 'open'
    check (status in
      ('open', 'running', 'completed', 'cancelled')),
  winner_id uuid
    references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists
  public.game_bracket_participants (
  bracket_id uuid not null
    references public.game_brackets (id) on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  status text not null default 'invited'
    check (status in ('invited', 'accepted', 'declined')),
  seed integer check (seed is null or seed between 1 and 16),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (bracket_id, user_id)
);
create table if not exists public.game_bracket_matches (
  id uuid primary key default gen_random_uuid(),
  bracket_id uuid not null
    references public.game_brackets (id) on delete cascade,
  round integer not null check (round between 1 and 4),
  slot integer not null check (slot between 0 and 7),
  player_one_id uuid
    references public.user_profiles (id) on delete set null,
  player_two_id uuid
    references public.user_profiles (id) on delete set null,
  score_one numeric check (score_one is null
    or (score_one >= 0 and score_one <= 100000000)),
  score_two numeric check (score_two is null
    or (score_two >= 0 and score_two <= 100000000)),
  winner_id uuid
    references public.user_profiles (id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'ready', 'completed', 'bye')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bracket_id, round, slot)
);
create index if not exists game_bracket_participants_user_idx
  on public.game_bracket_participants (user_id, status);
create index if not exists game_bracket_matches_bracket_idx
  on public.game_bracket_matches (bracket_id, round, slot);

alter table public.game_brackets enable row level security;
alter table public.game_bracket_participants
  enable row level security;
alter table public.game_bracket_matches
  enable row level security;
revoke all on public.game_brackets,
  public.game_bracket_participants,
  public.game_bracket_matches
  from public, anon, authenticated;
grant select on public.game_brackets,
  public.game_bracket_participants,
  public.game_bracket_matches to authenticated;

-- Participant/organiser check for RLS, security definer
-- so the policies never recurse into each other.
create or replace function
  public.game_bracket_visible(p_bracket uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.game_brackets b
    where b.id = p_bracket
      and (b.organiser_id = (select auth.uid())
        or exists (select 1
          from public.game_bracket_participants p
          where p.bracket_id = b.id
            and p.user_id = (select auth.uid())
            and p.status in ('invited', 'accepted'))));
$$;
revoke all on function public.game_bracket_visible(uuid)
  from public, anon, authenticated;
grant execute on function public.game_bracket_visible(uuid)
  to authenticated;

drop policy if exists "Brackets organiser or participant"
  on public.game_brackets;
create policy "Brackets organiser or participant"
  on public.game_brackets for select to authenticated
  using (public.game_bracket_visible(id));
drop policy if exists "Bracket participants visible"
  on public.game_bracket_participants;
create policy "Bracket participants visible"
  on public.game_bracket_participants
  for select to authenticated
  using (public.game_bracket_visible(bracket_id));
drop policy if exists "Bracket matches visible"
  on public.game_bracket_matches;
create policy "Bracket matches visible"
  on public.game_bracket_matches
  for select to authenticated
  using (public.game_bracket_visible(bracket_id));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'game_brackets', 'game_bracket_participants',
      'game_bracket_matches'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function
  public.games_bracket_tournaments_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_bracket_tournaments_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_bracket_tournaments_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_lab_partner_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_lab_partners_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_lab_partners_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_lab_partner_subject_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.game_bracket_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function
  public.game_bracket_blocked(uuid, uuid)
  from public, anon, authenticated;

-- Resequence accepted seeds 1..N in current seed order
-- after a withdrawal, so seeding stays gap-free.
create or replace function
  public.game_bracket_resequence(p_bracket uuid)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  with ordered as (
    select user_id,
      row_number() over (order by seed nulls last,
        created_at, user_id) as next_seed
    from public.game_bracket_participants
    where bracket_id = p_bracket and status = 'accepted')
  update public.game_bracket_participants p
    set seed = ordered.next_seed, updated_at = now()
    from ordered
    where p.bracket_id = p_bracket
      and p.user_id = ordered.user_id;
end;
$$;
revoke all on function public.game_bracket_resequence(uuid)
  from public, anon, authenticated;

-- Advance a decided match winner into the next round,
-- or crown the bracket winner after the final.
create or replace function
  public.game_bracket_advance(
    p_bracket uuid, p_round integer, p_slot integer,
    p_winner uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_size integer;
  v_rounds integer;
begin
  select size into v_size from public.game_brackets
    where id = p_bracket;
  v_rounds := case v_size when 4 then 2 when 8 then 3
    else 4 end;
  if p_round >= v_rounds then
    update public.game_brackets
      set status = 'completed', winner_id = p_winner,
          updated_at = now()
      where id = p_bracket and status = 'running';
    if found then
      perform public.bump_lifetime_stat(
        'game_brackets_completed');
      perform public.bump_daily_stat(
        'game_brackets_completed');
    end if;
    return;
  end if;
  if p_slot % 2 = 0 then
    update public.game_bracket_matches
      set player_one_id = p_winner,
          status = case when player_two_id is not null
            then 'ready' else 'pending' end,
          updated_at = now()
      where bracket_id = p_bracket
        and round = p_round + 1 and slot = p_slot / 2;
  else
    update public.game_bracket_matches
      set player_two_id = p_winner,
          status = case when player_one_id is not null
            then 'ready' else 'pending' end,
          updated_at = now()
      where bracket_id = p_bracket
        and round = p_round + 1 and slot = p_slot / 2;
  end if;
end;
$$;
revoke all on function public.game_bracket_advance(
  uuid, integer, integer, uuid)
  from public, anon, authenticated;

-- My brackets: organised by me or I am an invited or
-- accepted participant, with participants and matches.
-- Outsiders never see a bracket or its join code.
create or replace function public.my_game_brackets()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.games_bracket_tournaments_enabled(),
    'brackets', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', b.id,
          'title', b.title,
          'game', b.game,
          'size', b.size,
          'joinCode', b.join_code,
          'status', b.status,
          'organiserId', b.organiser_id,
          'organiserUsername', coalesce(
            (select '@' || username
             from public.user_profiles
             where id = b.organiser_id), ''),
          'winnerId', b.winner_id,
          'winnerUsername', coalesce(
            (select '@' || username
             from public.user_profiles
             where id = b.winner_id), ''),
          'myStatus', (select p.status
            from public.game_bracket_participants p
            where p.bracket_id = b.id and p.user_id = v_me),
          'createdAt', b.created_at,
          'participants', coalesce((
            select jsonb_agg(jsonb_build_object(
                'userId', p.user_id,
                'username', coalesce('@' || pr.username, ''),
                'status', p.status,
                'seed', p.seed)
              order by case p.status
                  when 'accepted' then 0
                  when 'invited' then 1 else 2 end,
                p.seed nulls last, p.created_at)
            from public.game_bracket_participants p
            join public.user_profiles pr on pr.id = p.user_id
            where p.bracket_id = b.id), '[]'::jsonb),
          'matches', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', m.id,
                'round', m.round,
                'slot', m.slot,
                'playerOneId', m.player_one_id,
                'playerOneUsername', coalesce(
                  (select '@' || username
                   from public.user_profiles
                   where id = m.player_one_id), ''),
                'playerTwoId', m.player_two_id,
                'playerTwoUsername', coalesce(
                  (select '@' || username
                   from public.user_profiles
                   where id = m.player_two_id), ''),
                'scoreOne', m.score_one,
                'scoreTwo', m.score_two,
                'winnerId', m.winner_id,
                'winnerUsername', coalesce(
                  (select '@' || username
                   from public.user_profiles
                   where id = m.winner_id), ''),
                'status', m.status)
              order by m.round, m.slot)
            from public.game_bracket_matches m
            where m.bracket_id = b.id), '[]'::jsonb))
        order by b.created_at desc, b.id)
      from public.game_brackets b
      where b.organiser_id = v_me
         or exists (select 1
           from public.game_bracket_participants p
           where p.bracket_id = b.id and p.user_id = v_me
             and p.status in ('invited', 'accepted'))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_game_brackets()
  from public, anon;
grant execute on function public.my_game_brackets()
  to authenticated;

create or replace function public.create_game_bracket(
  p_title text, p_game text, p_size integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.games_bracket_tournaments_enabled()
     or char_length(btrim(coalesce(p_title, '')))
          not between 1 and 80
     or coalesce(p_game, '') not in (
          'typing', 'trivia', 'memory', 'merge', 'snake',
          'mines', 'word')
     or coalesce(p_size, 0) not in (4, 8, 16) then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    select string_agg(substr(
      'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
      1 + floor(random() * 31)::integer, 1), '')
      into v_code from generate_series(1, 6);
    begin
      insert into public.game_brackets (
        organiser_id, title, game, size, join_code)
      values (v_me, btrim(p_title), p_game, p_size, v_code)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 20 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.game_bracket_participants (
    bracket_id, user_id, status, seed)
  values (v_id, v_me, 'accepted', 1);
  perform public.bump_lifetime_stat('game_brackets_created');
  perform public.bump_daily_stat('game_brackets_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'joinCode', v_code);
end;
$$;
revoke all on function
  public.create_game_bracket(text, text, integer)
  from public, anon;
grant execute on function
  public.create_game_bracket(text, text, integer)
  to authenticated;

-- Invite by @username: organiser only, bracket open,
-- blocked excluded both ways, capacity counts accepted
-- plus invited so the bracket can never overfill.
create or replace function
  public.invite_game_bracket_participant(
    p_bracket_id uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_b public.game_brackets%rowtype;
  v_target uuid;
  v_existing text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_b from public.game_brackets
    where id = p_bracket_id for update;
  if not found or v_b.organiser_id <> v_me
     or v_b.status <> 'open'
     or not public.games_bracket_tournaments_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select id into v_target from public.user_profiles
    where lower(username) = lower(regexp_replace(
            btrim(coalesce(p_username, '')), '^@+', ''))
      and is_active = true and is_discoverable = true
      and nullif(btrim(username), '') is not null;
  if v_target is null or v_target = v_me
     or public.game_bracket_blocked(v_me, v_target) then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_existing
    from public.game_bracket_participants
    where bracket_id = v_b.id and user_id = v_target;
  if v_existing in ('invited', 'accepted') then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*) from public.game_bracket_participants
      where bracket_id = v_b.id
        and status in ('invited', 'accepted')) >= v_b.size then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.game_bracket_participants (
    bracket_id, user_id, status, seed)
  values (v_b.id, v_target, 'invited', null)
  on conflict (bracket_id, user_id) do update
    set status = 'invited', seed = null, updated_at = now();
  perform public.bump_lifetime_stat('game_bracket_invites');
  perform public.bump_daily_stat('game_bracket_invites');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.invite_game_bracket_participant(uuid, text)
  from public, anon;
grant execute on function
  public.invite_game_bracket_participant(uuid, text)
  to authenticated;

-- Join by code: signed-in, bracket open, blocked with
-- the organiser excluded, same capacity rule.
create or replace function public.join_game_bracket(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_b public.game_brackets%rowtype;
  v_existing text;
  v_seed integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_b from public.game_brackets
    where join_code = upper(btrim(coalesce(p_code, '')))
    for update;
  if not found or v_b.status <> 'open'
     or not public.games_bracket_tournaments_enabled()
     or public.game_bracket_blocked(v_me, v_b.organiser_id) then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_existing
    from public.game_bracket_participants
    where bracket_id = v_b.id and user_id = v_me;
  if v_existing in ('invited', 'accepted') then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*) from public.game_bracket_participants
      where bracket_id = v_b.id
        and status in ('invited', 'accepted')) >= v_b.size then
    return jsonb_build_object('ok', false);
  end if;
  select coalesce(max(seed), 0) + 1 into v_seed
    from public.game_bracket_participants
    where bracket_id = v_b.id and status = 'accepted';
  insert into public.game_bracket_participants (
    bracket_id, user_id, status, seed)
  values (v_b.id, v_me, 'accepted', v_seed)
  on conflict (bracket_id, user_id) do update
    set status = 'accepted', seed = excluded.seed,
        updated_at = now();
  perform public.bump_lifetime_stat('game_bracket_joins');
  perform public.bump_daily_stat('game_bracket_joins');
  return jsonb_build_object('ok', true, 'id', v_b.id);
end;
$$;
revoke all on function public.join_game_bracket(text)
  from public, anon;
grant execute on function public.join_game_bracket(text)
  to authenticated;

-- Accept an invite, decline it, or withdraw an accepted
-- place before the start. Declining and withdrawing
-- work while the feature is off.
create or replace function public.respond_game_bracket(
  p_bracket_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_b public.game_brackets%rowtype;
  v_status text;
  v_seed integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_b from public.game_brackets
    where id = p_bracket_id for update;
  if not found or v_b.status <> 'open' then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_status
    from public.game_bracket_participants
    where bracket_id = v_b.id and user_id = v_me
    for update;
  if p_action = 'accept' then
    if v_status <> 'invited'
       or not public.games_bracket_tournaments_enabled()
       or public.game_bracket_blocked(v_me, v_b.organiser_id)
       or (select count(*)
           from public.game_bracket_participants
           where bracket_id = v_b.id
             and status = 'accepted') >= v_b.size then
      return jsonb_build_object('ok', false);
    end if;
    select coalesce(max(seed), 0) + 1 into v_seed
      from public.game_bracket_participants
      where bracket_id = v_b.id and status = 'accepted';
    update public.game_bracket_participants
      set status = 'accepted', seed = v_seed,
          updated_at = now()
      where bracket_id = v_b.id and user_id = v_me;
    perform public.bump_lifetime_stat('game_bracket_accepts');
    perform public.bump_daily_stat('game_bracket_accepts');
    return jsonb_build_object('ok', true,
      'status', 'accepted');
  elsif p_action in ('decline', 'withdraw') then
    if (p_action = 'decline' and v_status <> 'invited')
       or (p_action = 'withdraw'
           and (v_status <> 'accepted'
                or v_me = v_b.organiser_id)) then
      return jsonb_build_object('ok', false);
    end if;
    update public.game_bracket_participants
      set status = 'declined', seed = null,
          updated_at = now()
      where bracket_id = v_b.id and user_id = v_me;
    perform public.game_bracket_resequence(v_b.id);
    perform public.bump_lifetime_stat('game_bracket_declines');
    perform public.bump_daily_stat('game_bracket_declines');
    return jsonb_build_object('ok', true,
      'status', 'declined');
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function
  public.respond_game_bracket(uuid, text)
  from public, anon;
grant execute on function
  public.respond_game_bracket(uuid, text)
  to authenticated;

-- Organiser actions: seed up/down (swap with the
-- neighbour), start (full, or more than half accepted
-- with byes for the top seeds), cancel (works while
-- off, any time before completion).
create or replace function public.manage_game_bracket(
  p_bracket_id uuid, p_action text,
  p_user_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_b public.game_brackets%rowtype;
  v_seed integer;
  v_other uuid;
  v_accepted integer;
  v_rounds integer;
  v_order integer[];
  v_next integer[];
  v_round integer;
  v_slot integer;
  v_one uuid;
  v_two uuid;
  v_match public.game_bracket_matches%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_b from public.game_brackets
    where id = p_bracket_id for update;
  if not found or v_b.organiser_id <> v_me then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'cancel' then
    if v_b.status not in ('open', 'running') then
      return jsonb_build_object('ok', false);
    end if;
    update public.game_brackets
      set status = 'cancelled', updated_at = now()
      where id = v_b.id;
    perform public.bump_lifetime_stat(
      'game_brackets_cancelled');
    perform public.bump_daily_stat(
      'game_brackets_cancelled');
    return jsonb_build_object('ok', true,
      'status', 'cancelled');
  end if;
  if v_b.status <> 'open'
     or not public.games_bracket_tournaments_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  if p_action in ('seed_up', 'seed_down') then
    select seed into v_seed
      from public.game_bracket_participants
      where bracket_id = v_b.id and user_id = p_user_id
        and status = 'accepted';
    if v_seed is null then
      return jsonb_build_object('ok', false);
    end if;
    select user_id into v_other
      from public.game_bracket_participants
      where bracket_id = v_b.id and status = 'accepted'
        and seed = v_seed + case p_action
          when 'seed_up' then -1 else 1 end;
    if v_other is null then
      return jsonb_build_object('ok', false);
    end if;
    update public.game_bracket_participants
      set seed = case when user_id = p_user_id
            then v_seed + case p_action
              when 'seed_up' then -1 else 1 end
            else v_seed end,
          updated_at = now()
      where bracket_id = v_b.id
        and user_id in (p_user_id, v_other);
    return jsonb_build_object('ok', true);
  elsif p_action = 'start' then
    select count(*) into v_accepted
      from public.game_bracket_participants
      where bracket_id = v_b.id and status = 'accepted';
    -- Full, or byes: more than half accepted means every
    -- first-round pair has at least one player and the
    -- top seeds take the byes.
    if v_accepted <= v_b.size / 2 then
      return jsonb_build_object('ok', false);
    end if;
    perform public.game_bracket_resequence(v_b.id);
    v_rounds := case v_b.size when 4 then 2 when 8 then 3
      else 4 end;
    -- Standard seeding order: 1 plays last, 2 plays
    -- second-last, and so on (size 8: 1,8,4,5,2,7,3,6).
    v_order := array[1, 2];
    while cardinality(v_order) < v_b.size loop
      v_next := '{}';
      for v_slot in 1 .. cardinality(v_order) loop
        v_next := v_next || v_order[v_slot]
          || (2 * cardinality(v_order) + 1
              - v_order[v_slot]);
      end loop;
      v_order := v_next;
    end loop;
    for v_round in 1 .. v_rounds loop
      for v_slot in 0 .. (v_b.size / (2 ^ v_round)) - 1 loop
        v_one := null; v_two := null;
        if v_round = 1 then
          select user_id into v_one
            from public.game_bracket_participants
            where bracket_id = v_b.id
              and status = 'accepted'
              and seed = v_order[v_slot * 2 + 1];
          select user_id into v_two
            from public.game_bracket_participants
            where bracket_id = v_b.id
              and status = 'accepted'
              and seed = v_order[v_slot * 2 + 2];
        end if;
        insert into public.game_bracket_matches (
          bracket_id, round, slot, player_one_id,
          player_two_id, winner_id, status)
        values (v_b.id, v_round, v_slot, v_one, v_two,
          case when v_round = 1
                and (v_one is null) <> (v_two is null)
               then coalesce(v_one, v_two) end,
          case when v_round = 1
                and (v_one is null) <> (v_two is null)
               then 'bye'
               when v_one is not null and v_two is not null
               then 'ready' else 'pending' end);
      end loop;
    end loop;
    update public.game_brackets
      set status = 'running', updated_at = now()
      where id = v_b.id;
    for v_match in
      select * from public.game_bracket_matches
      where bracket_id = v_b.id and status = 'bye'
      order by slot loop
      perform public.bump_lifetime_stat('game_bracket_byes');
      perform public.bump_daily_stat('game_bracket_byes');
      perform public.game_bracket_advance(
        v_b.id, v_match.round, v_match.slot,
        v_match.winner_id);
    end loop;
    perform public.bump_lifetime_stat('game_bracket_starts');
    perform public.bump_daily_stat('game_bracket_starts');
    return jsonb_build_object('ok', true,
      'status', 'running');
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function
  public.manage_game_bracket(uuid, text, uuid)
  from public, anon;
grant execute on function
  public.manage_game_bracket(uuid, text, uuid)
  to authenticated;

-- Submit my own match score from the seeded game flow:
-- I must be a player in this ready match, the game must
-- be the bracket game, one score each. Higher score
-- advances server-side; a tie clears both for a replay.
create or replace function
  public.submit_game_bracket_score(
    p_match_id uuid, p_game text, p_score numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_m public.game_bracket_matches%rowtype;
  v_b public.game_brackets%rowtype;
  v_winner uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_m from public.game_bracket_matches
    where id = p_match_id for update;
  if not found then return jsonb_build_object('ok', false); end if;
  select * into v_b from public.game_brackets
    where id = v_m.bracket_id for update;
  if not public.games_bracket_tournaments_enabled()
     or v_b.status <> 'running'
     or v_m.status <> 'ready'
     or coalesce(p_game, '') <> v_b.game
     or p_score is null or p_score < 0
     or p_score > 100000000
     or (v_me <> v_m.player_one_id
         and v_me <> v_m.player_two_id)
     or (v_me = v_m.player_one_id
         and v_m.score_one is not null)
     or (v_me = v_m.player_two_id
         and v_m.score_two is not null) then
    return jsonb_build_object('ok', false);
  end if;
  if v_me = v_m.player_one_id then
    update public.game_bracket_matches
      set score_one = p_score, updated_at = now()
      where id = v_m.id returning * into v_m;
  else
    update public.game_bracket_matches
      set score_two = p_score, updated_at = now()
      where id = v_m.id returning * into v_m;
  end if;
  perform public.bump_lifetime_stat('game_bracket_scores');
  perform public.bump_daily_stat('game_bracket_scores');
  if v_m.score_one is null or v_m.score_two is null then
    return jsonb_build_object('ok', true,
      'status', 'waiting');
  end if;
  if v_m.score_one = v_m.score_two then
    update public.game_bracket_matches
      set score_one = null, score_two = null,
          updated_at = now()
      where id = v_m.id;
    perform public.bump_lifetime_stat('game_bracket_ties');
    perform public.bump_daily_stat('game_bracket_ties');
    return jsonb_build_object('ok', true, 'status', 'tie');
  end if;
  v_winner := case when v_m.score_one > v_m.score_two
    then v_m.player_one_id else v_m.player_two_id end;
  update public.game_bracket_matches
    set winner_id = v_winner, status = 'completed',
        updated_at = now()
    where id = v_m.id;
  perform public.bump_lifetime_stat(
    'game_bracket_matches_decided');
  perform public.bump_daily_stat(
    'game_bracket_matches_decided');
  perform public.game_bracket_advance(
    v_b.id, v_m.round, v_m.slot, v_winner);
  return jsonb_build_object('ok', true,
    'status', 'decided', 'winnerId', v_winner);
end;
$$;
revoke all on function
  public.submit_game_bracket_score(uuid, text, numeric)
  from public, anon;
grant execute on function
  public.submit_game_bracket_score(uuid, text, numeric)
  to authenticated;

create or replace function
  public.admin_game_bracket_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'bracketsCreated', public.lifetime_stat(
      'game_brackets_created'),
    'bracketsCreatedToday', public.daily_stat(
      'game_brackets_created'),
    'bracketsOpenNow', (select count(*)
      from public.game_brackets where status = 'open'),
    'bracketsRunningNow', (select count(*)
      from public.game_brackets where status = 'running'),
    'bracketsCompleted', public.lifetime_stat(
      'game_brackets_completed'),
    'bracketsCancelled', public.lifetime_stat(
      'game_brackets_cancelled'),
    'bracketInvites', public.lifetime_stat(
      'game_bracket_invites'),
    'bracketJoins', public.lifetime_stat(
      'game_bracket_joins'),
    'bracketAccepts', public.lifetime_stat(
      'game_bracket_accepts'),
    'bracketDeclines', public.lifetime_stat(
      'game_bracket_declines'),
    'bracketStarts', public.lifetime_stat(
      'game_bracket_starts'),
    'bracketMatchesDecided', public.lifetime_stat(
      'game_bracket_matches_decided'),
    'bracketScores', public.lifetime_stat(
      'game_bracket_scores'),
    'bracketByes', public.lifetime_stat(
      'game_bracket_byes'),
    'bracketTies', public.lifetime_stat(
      'game_bracket_ties'),
    'bracketParticipantsNow', (select count(*)
      from public.game_bracket_participants
      where status in ('invited', 'accepted')));
end;
$$;
revoke all on function public.admin_game_bracket_stats()
  from public, anon;
grant execute on function public.admin_game_bracket_stats()
  to authenticated;

-- Count one lab partner subject filter use; never which
-- subject was picked.
create or replace function
  public.record_academics_lab_partner_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .academics_lab_partner_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_lab_partner_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_lab_partner_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_lab_partner_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_lab_partner_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_lab_partner_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'labPartnerSubjectFilterUses', public.lifetime_stat(
      'academics_lab_partner_subject_filter_uses'),
    'labPartnerSubjectFilterUsesToday', public.daily_stat(
      'academics_lab_partner_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_lab_partner_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_lab_partner_subject_filter_stats()
  to authenticated;
