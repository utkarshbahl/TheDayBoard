-- Games Corner usage stats: one row per finished game, per signed-in user.
create table if not exists public.game_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  game text not null check (game in ('typing', 'reaction', 'stop')),
  score numeric,
  accuracy integer check (accuracy is null or (accuracy >= 0 and accuracy <= 100)),
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  won boolean,
  players integer check (players is null or players > 0),
  created_at timestamptz not null default now()
);

create index if not exists game_events_user_created_idx
  on public.game_events (user_id, created_at desc);
create index if not exists game_events_game_created_idx
  on public.game_events (game, created_at desc);

alter table public.game_events enable row level security;

drop policy if exists "Users record own game events" on public.game_events;
create policy "Users record own game events"
  on public.game_events for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users read own game events" on public.game_events;
create policy "Users read own game events"
  on public.game_events for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Admins read all game events" on public.game_events;
create policy "Admins read all game events"
  on public.game_events for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
