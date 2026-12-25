-- Games rematch (v391): after a completed multiplayer challenge, a
-- plain-text Rematch sends a fresh challenge for the same game to the
-- same @username through the existing create_game_challenge. This
-- migration only adds the Admin switch and honest counting: one row
-- per rematch challenge actually created, daily IST counts, and a
-- lifetime total that is never decremented.

insert into public.site_settings (key, value) values
  ('games_rematch_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.game_rematches (
  new_challenge_id uuid primary key
    references public.game_challenges(id) on delete cascade,
  source_challenge_id uuid
    references public.game_challenges(id) on delete set null,
  sender_id uuid not null references public.user_profiles(id) on delete cascade,
  game text not null,
  created_at timestamptz not null default now()
);

create index if not exists game_rematches_sender_idx
  on public.game_rematches (sender_id, created_at desc);

alter table public.game_rematches enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.
revoke all on public.game_rematches from public, anon, authenticated;

-- One row per IST day a rematch was sent. No user ids, no text.
create table if not exists public.game_rematch_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.game_rematch_daily enable row level security;
revoke all on public.game_rematch_daily from public, anon, authenticated;

-- Called right after create_game_challenge succeeds for a rematch.
-- Validates the pair really is a rematch (same game, same two people,
-- source completed, caller sent the new one) so the counter cannot be
-- inflated by calling it for ordinary challenges. Idempotent per new
-- challenge. Returns true only when this call counted the rematch.
create or replace function public.record_game_rematch(
  p_source_challenge_id uuid, p_new_challenge_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  src public.game_challenges;
  fresh public.game_challenges;
  inserted boolean;
begin
  if auth.uid() is null then return false; end if;
  if exists (select 1 from public.site_settings
      where key = 'games_rematch_enabled' and value = 'false') then
    return false;
  end if;
  select * into src from public.game_challenges
   where id = p_source_challenge_id;
  select * into fresh from public.game_challenges
   where id = p_new_challenge_id;
  if src.id is null or fresh.id is null then return false; end if;
  if src.status <> 'completed' then return false; end if;
  if fresh.challenger_id <> auth.uid() then return false; end if;
  if fresh.game <> src.game then return false; end if;
  if auth.uid() not in (src.challenger_id, src.opponent_id) then
    return false;
  end if;
  if fresh.opponent_id <> (case when auth.uid() = src.challenger_id
      then src.opponent_id else src.challenger_id end) then
    return false;
  end if;
  insert into public.game_rematches
    (new_challenge_id, source_challenge_id, sender_id, game)
  values (fresh.id, src.id, auth.uid(), fresh.game)
  on conflict (new_challenge_id) do nothing;
  get diagnostics inserted = row_count;
  if not inserted then return false; end if;
  insert into public.game_rematch_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.game_rematch_daily.uses + 1;
  perform public.bump_lifetime_stat('game_rematches');
  return true;
end;
$$;

revoke all on function public.record_game_rematch(uuid, uuid) from public, anon;
grant execute on function public.record_game_rematch(uuid, uuid) to authenticated;

create or replace function public.admin_game_rematch_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'rematchesTotal', public.lifetime_stat('game_rematches'),
    'rematchesToday', coalesce(
      (select uses from public.game_rematch_daily where day = ist_today), 0),
    'rematchesPending', (select count(*) from public.game_rematches r
      join public.game_challenges c on c.id = r.new_challenge_id
      where c.status = 'pending'),
    'rematchPlayers', (select count(distinct sender_id) from public.game_rematches)
  );
end;
$$;

revoke all on function public.admin_game_rematch_stats() from public, anon;
grant execute on function public.admin_game_rematch_stats() to authenticated;

notify pgrst, 'reload schema';
