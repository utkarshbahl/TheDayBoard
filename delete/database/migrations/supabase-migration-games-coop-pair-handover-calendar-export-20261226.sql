-- Games co-op pair challenges (v578 BIG) + Lost & Found
-- handover calendar export (v578 SMALL). Co-op: invite one
-- @username to reach a shared target score together in a
-- scored game where higher is better; both play seeded runs
-- inside the window and each player's best counts. It
-- completes as soon as the combined best reaches the
-- target, or when both players have a score in, whichever
-- comes first. Either player can cancel before completion;
-- a rematch is a fresh invite. Participant-only RLS, RPC
-- writes, @username labels, no public counts, no ratings,
-- no reminders. Calendar export: counted server-side
-- against an agreed future handover, either party only.
-- Lifetime counters only grow. Games, targets and bounds
-- mirror GAMES.coopChallenges; the export mirrors
-- LOST_FOUND.claims.handover.calendarExport.

insert into public.site_settings (key, value) values
  ('games_coop_challenges_enabled', 'true'),
  ('lost_found_handover_calendar_export_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('game_coop_challenges', 0),
  ('game_coop_challenges_accepted', 0),
  ('game_coop_challenge_scores', 0),
  ('game_coop_challenges_completed', 0),
  ('game_coop_challenges_target_reached', 0),
  ('game_coop_challenge_rematches', 0),
  ('lost_found_handover_calendar_exports', 0)
on conflict (stat_key) do nothing;

create table if not exists public.game_coop_challenges (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game in
    ('typing','trivia','memory','merge','snake','mines','word')),
  creator_id uuid not null
    references public.user_profiles (id) on delete cascade,
  partner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  target_score numeric not null check (target_score > 0),
  creator_score numeric
    check (creator_score is null
           or (creator_score >= 0 and creator_score <= 100000000)),
  partner_score numeric
    check (partner_score is null
           or (partner_score >= 0 and partner_score <= 100000000)),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'completed',
                      'expired', 'declined', 'cancelled')),
  expires_at timestamptz not null
    default (now() + interval '72 hours'),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (creator_id <> partner_id)
);
create index if not exists game_coop_challenges_status_idx
  on public.game_coop_challenges (status, expires_at);
create index if not exists game_coop_challenges_creator_idx
  on public.game_coop_challenges (creator_id, created_at desc);
create index if not exists game_coop_challenges_partner_idx
  on public.game_coop_challenges (partner_id, created_at desc);

alter table public.game_coop_challenges
  enable row level security;
revoke all on public.game_coop_challenges
  from public, anon, authenticated;
grant select on public.game_coop_challenges to authenticated;
drop policy if exists "Co-op players view challenges"
  on public.game_coop_challenges;
create policy "Co-op players view challenges"
  on public.game_coop_challenges
  for select to authenticated
  using ((select auth.uid()) in (creator_id, partner_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'game_coop_challenges') then
    alter publication supabase_realtime
      add table public.game_coop_challenges;
  end if;
end $$;

create or replace function public.coop_challenges_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_coop_challenges_enabled'
      and value = 'false');
$$;
revoke all on function public.coop_challenges_enabled()
  from public, anon, authenticated;

create or replace function public.expire_coop_challenges()
returns void language sql security definer
set search_path = '' as $$
  update public.game_coop_challenges
     set status = 'expired', updated_at = now()
   where status in ('invited', 'active')
     and expires_at <= now()
$$;
revoke all on function public.expire_coop_challenges()
  from public, anon, authenticated;

-- Shared target bounds per game, mirroring the central
-- GAMES.coopChallenges.targetBounds.
create or replace function public.coop_target_bounds(p_game text)
returns numeric[] language sql immutable
set search_path = '' as $$
  select case p_game
    when 'typing' then array[20, 240]::numeric[]
    when 'trivia' then array[200, 5000]::numeric[]
    when 'memory' then array[200, 4000]::numeric[]
    when 'merge' then array[500, 20000]::numeric[]
    when 'snake' then array[4, 200]::numeric[]
    when 'mines' then array[100, 4000]::numeric[]
    when 'word' then array[100, 1200]::numeric[]
  end
$$;
revoke all on function public.coop_target_bounds(text)
  from public, anon, authenticated;

create or replace function public.coop_challenge_json(
  c public.game_coop_challenges)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'game', c.game,
    'creator_id', c.creator_id, 'partner_id', c.partner_id,
    'creator_username', (select '@' || username
      from public.user_profiles where id = c.creator_id),
    'partner_username', (select '@' || username
      from public.user_profiles where id = c.partner_id),
    'target_score', c.target_score,
    'creator_score', c.creator_score,
    'partner_score', c.partner_score,
    'combined_score', coalesce(c.creator_score, 0)
      + coalesce(c.partner_score, 0),
    'status', c.status, 'expires_at', c.expires_at,
    'completed_at', c.completed_at,
    'created_at', c.created_at, 'updated_at', c.updated_at)
$$;
revoke all on function
  public.coop_challenge_json(public.game_coop_challenges)
  from public, anon, authenticated;

create or replace function public.create_coop_challenge(
  p_partner_username text, p_game text,
  p_target_score numeric, p_rematch_of uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_partner uuid;
  v_bounds numeric[] := public.coop_target_bounds(p_game);
  v_created public.game_coop_challenges;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.coop_challenges_enabled() then
    raise exception 'Co-op challenges are currently unavailable';
  end if;
  if v_bounds is null then
    raise exception 'Choose a scored game';
  end if;
  if p_target_score is null
     or p_target_score < v_bounds[1]
     or p_target_score > v_bounds[2] then
    raise exception 'Target is outside the allowed range';
  end if;
  select id into v_partner from public.user_profiles
   where lower(username) = lower(regexp_replace(
           trim(coalesce(p_partner_username, '')), '^@', ''))
     and is_active
     and nullif(trim(username), '') is not null;
  if v_partner is null then
    raise exception 'That @username was not found';
  end if;
  if v_partner = v_me then
    raise exception 'Pick someone other than you';
  end if;
  perform public.expire_coop_challenges();
  if exists (select 1 from public.game_coop_challenges
             where game = p_game
               and status in ('invited', 'active')
               and ((creator_id = v_me and partner_id = v_partner)
                 or (creator_id = v_partner
                     and partner_id = v_me))) then
    raise exception 'You already have an open co-op challenge together in this game';
  end if;
  if p_rematch_of is not null and not exists (
      select 1 from public.game_coop_challenges
       where id = p_rematch_of and status = 'completed'
         and game = p_game
         and v_me in (creator_id, partner_id)
         and v_partner in (creator_id, partner_id)) then
    raise exception 'That rematch is not available';
  end if;
  insert into public.game_coop_challenges
    (game, creator_id, partner_id, target_score)
  values (p_game, v_me, v_partner, p_target_score)
  returning * into v_created;
  perform public.bump_lifetime_stat('game_coop_challenges');
  perform public.bump_daily_stat('game_coop_challenges');
  if p_rematch_of is not null then
    perform public.bump_lifetime_stat(
      'game_coop_challenge_rematches');
  end if;
  return public.coop_challenge_json(v_created);
end $$;
revoke all on function public.create_coop_challenge(
  text, text, numeric, uuid) from public, anon, authenticated;
grant execute on function public.create_coop_challenge(
  text, text, numeric, uuid) to authenticated;

-- Accept/decline are the invited partner's; either player
-- can cancel before completion, even while the feature is
-- off, so an open challenge can always be closed.
create or replace function public.respond_coop_challenge(
  p_challenge_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_c public.game_coop_challenges;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  perform public.expire_coop_challenges();
  select * into v_c from public.game_coop_challenges
   where id = p_challenge_id for update;
  if not found or v_me not in (v_c.creator_id, v_c.partner_id) then
    raise exception 'Challenge not found';
  end if;
  if p_action = 'accept' then
    if not public.coop_challenges_enabled() then
      raise exception 'Co-op challenges are currently unavailable';
    end if;
    if v_c.status <> 'invited' or v_me <> v_c.partner_id then
      raise exception 'Nothing to accept';
    end if;
    update public.game_coop_challenges
       set status = 'active', updated_at = now()
     where id = p_challenge_id returning * into v_c;
    perform public.bump_lifetime_stat(
      'game_coop_challenges_accepted');
  elsif p_action = 'decline' then
    if v_c.status <> 'invited' or v_me <> v_c.partner_id then
      raise exception 'Nothing to decline';
    end if;
    update public.game_coop_challenges
       set status = 'declined', updated_at = now()
     where id = p_challenge_id returning * into v_c;
  elsif p_action = 'cancel' then
    if v_c.status not in ('invited', 'active') then
      raise exception 'Nothing to cancel';
    end if;
    update public.game_coop_challenges
       set status = 'cancelled', updated_at = now()
     where id = p_challenge_id returning * into v_c;
  else
    raise exception 'That action is not available';
  end if;
  return public.coop_challenge_json(v_c);
end $$;
revoke all on function public.respond_coop_challenge(uuid, text)
  from public, anon, authenticated;
grant execute on function public.respond_coop_challenge(uuid, text)
  to authenticated;

-- Score submission: self only, the challenge's own game is
-- fixed on the row, active window only. Each player's best
-- counts; completion when the combined best reaches the
-- target or both players have a score in.
create or replace function public.submit_coop_challenge_score(
  p_challenge_id uuid, p_score numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_c public.game_coop_challenges;
  v_combined numeric;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if not public.coop_challenges_enabled() then
    raise exception 'Co-op challenges are currently unavailable';
  end if;
  if p_score is null or p_score < 0 or p_score > 100000000 then
    raise exception 'That score is not available';
  end if;
  perform public.expire_coop_challenges();
  select * into v_c from public.game_coop_challenges
   where id = p_challenge_id for update;
  if not found or v_me not in (v_c.creator_id, v_c.partner_id) then
    raise exception 'Challenge not found';
  end if;
  if v_c.status <> 'active' or v_c.expires_at <= now() then
    raise exception 'This co-op challenge is not active';
  end if;
  if v_me = v_c.creator_id then
    update public.game_coop_challenges
       set creator_score = greatest(
             coalesce(creator_score, 0), p_score),
           updated_at = now()
     where id = p_challenge_id returning * into v_c;
  else
    update public.game_coop_challenges
       set partner_score = greatest(
             coalesce(partner_score, 0), p_score),
           updated_at = now()
     where id = p_challenge_id returning * into v_c;
  end if;
  perform public.bump_lifetime_stat('game_coop_challenge_scores');
  v_combined := coalesce(v_c.creator_score, 0)
    + coalesce(v_c.partner_score, 0);
  if v_combined >= v_c.target_score
     or (v_c.creator_score is not null
         and v_c.partner_score is not null) then
    update public.game_coop_challenges
       set status = 'completed', completed_at = now(),
           updated_at = now()
     where id = p_challenge_id returning * into v_c;
    perform public.bump_lifetime_stat(
      'game_coop_challenges_completed');
    perform public.bump_daily_stat(
      'game_coop_challenges_completed');
    if v_combined >= v_c.target_score then
      perform public.bump_lifetime_stat(
        'game_coop_challenges_target_reached');
    end if;
  end if;
  return public.coop_challenge_json(v_c);
end $$;
revoke all on function
  public.submit_coop_challenge_score(uuid, numeric)
  from public, anon, authenticated;
grant execute on function
  public.submit_coop_challenge_score(uuid, numeric)
  to authenticated;

create or replace function public.list_coop_challenges()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  perform public.expire_coop_challenges();
  return coalesce((
    select jsonb_agg(public.coop_challenge_json(c)
                     order by c.created_at desc)
      from public.game_coop_challenges c
     where v_me in (c.creator_id, c.partner_id)), '[]'::jsonb);
end $$;
revoke all on function public.list_coop_challenges()
  from public, anon, authenticated;
grant execute on function public.list_coop_challenges()
  to authenticated;

create or replace function public.admin_game_coop_challenge_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  perform public.expire_coop_challenges();
  return jsonb_build_object(
    'coopCreated', public.lifetime_stat('game_coop_challenges'),
    'coopCreatedToday', public.daily_stat('game_coop_challenges'),
    'coopAccepted', public.lifetime_stat(
      'game_coop_challenges_accepted'),
    'coopScores', public.lifetime_stat(
      'game_coop_challenge_scores'),
    'coopCompleted', public.lifetime_stat(
      'game_coop_challenges_completed'),
    'coopCompletedToday', public.daily_stat(
      'game_coop_challenges_completed'),
    'coopTargetReached', public.lifetime_stat(
      'game_coop_challenges_target_reached'),
    'coopRematches', public.lifetime_stat(
      'game_coop_challenge_rematches'),
    'coopInvitedNow', (select count(*)
      from public.game_coop_challenges where status = 'invited'),
    'coopActiveNow', (select count(*)
      from public.game_coop_challenges where status = 'active'));
end $$;
revoke all on function public.admin_game_coop_challenge_stats()
  from public, anon, authenticated;
grant execute on function public.admin_game_coop_challenge_stats()
  to authenticated;

-- Handover calendar export: either party, agreed handover
-- with a future time only, counted before download.
create or replace function
  public.record_lost_found_handover_calendar_export(
    p_claim_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key in (
               'lost_found_handover_enabled',
               'lost_found_handover_calendar_export_enabled')
               and value = 'false') then
    raise exception 'Handover calendar export is off';
  end if;
  if not exists (
      select 1 from public.lost_found_claims c
      join public.lost_found_claim_handovers h
        on h.claim_id = c.id
       where c.id = p_claim_id
         and v_me in (c.owner_id, c.claimant_id)
         and h.status = 'agreed'
         and h.meet_at > now()) then
    raise exception 'No agreed future handover to add';
  end if;
  perform public.bump_lifetime_stat(
    'lost_found_handover_calendar_exports');
  perform public.bump_daily_stat(
    'lost_found_handover_calendar_exports');
  return jsonb_build_object('ok', true);
end $$;
revoke all on function
  public.record_lost_found_handover_calendar_export(uuid)
  from public, anon, authenticated;
grant execute on function
  public.record_lost_found_handover_calendar_export(uuid)
  to authenticated;

create or replace function
  public.admin_lost_found_handover_calendar_export_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundHandoverCalendarExports', public.lifetime_stat(
      'lost_found_handover_calendar_exports'),
    'lostFoundHandoverCalendarExportsToday', public.daily_stat(
      'lost_found_handover_calendar_exports'));
end $$;
revoke all on function
  public.admin_lost_found_handover_calendar_export_stats()
  from public, anon, authenticated;
grant execute on function
  public.admin_lost_found_handover_calendar_export_stats()
  to authenticated;
