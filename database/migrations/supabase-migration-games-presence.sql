-- Games live players: heartbeat presence while the Games page is open,
-- so Admin can show who is playing right now (game_events only records
-- finished games).
create table if not exists public.game_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  game text check (game in ('typing', 'reaction', 'stop')),
  last_seen_at timestamptz not null default now()
);
create index if not exists game_presence_seen_idx
  on public.game_presence (last_seen_at);

alter table public.game_presence enable row level security;
grant select, insert, update, delete on public.game_presence to authenticated;
drop policy if exists "Users heartbeat own game presence" on public.game_presence;
create policy "Users heartbeat own game presence" on public.game_presence
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "Users update own game presence" on public.game_presence;
create policy "Users update own game presence" on public.game_presence
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "Users clear own game presence" on public.game_presence;
create policy "Users clear own game presence" on public.game_presence
  for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Admins read game presence" on public.game_presence;
create policy "Admins read game presence" on public.game_presence
  for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
