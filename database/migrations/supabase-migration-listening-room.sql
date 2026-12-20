-- Jam: host-synced playback rooms, queue and chat.
-- Rooms auto-expire; queue/chat cascade-delete with the room.
create table if not exists public.listening_rooms (
  code text primary key check (code ~ '^([0-9]{4}|[0-9]{6})$'),
  host_id uuid not null references auth.users(id) on delete cascade,
  host_name text not null check (char_length(host_name) between 1 and 80),
  provider text check (provider in ('youtube', 'spotify', 'apple')),
  video_id text check (video_id is null or char_length(video_id) <= 32),
  track_url text check (track_url is null or char_length(track_url) <= 500),
  is_playing boolean not null default false,
  position_seconds double precision not null default 0 check (position_seconds >= 0),
  state_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at <= now() + interval '7 hours')
);
create table if not exists public.listening_queue (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.listening_rooms(code) on delete cascade,
  added_by uuid not null references auth.users(id) on delete cascade,
  added_by_name text not null check (char_length(added_by_name) between 1 and 80),
  provider text not null check (provider in ('youtube', 'spotify', 'apple')),
  video_id text check (video_id is null or char_length(video_id) <= 32),
  track_url text not null check (char_length(track_url) <= 500),
  created_at timestamptz not null default now()
);
create table if not exists public.listening_messages (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.listening_rooms(code) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null check (char_length(sender_name) between 1 and 80),
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists listening_queue_room_idx on public.listening_queue (room_code, created_at);
create index if not exists listening_messages_room_idx on public.listening_messages (room_code, created_at);

alter table public.listening_rooms enable row level security;
alter table public.listening_queue enable row level security;
alter table public.listening_messages enable row level security;
grant select, insert, update, delete on public.listening_rooms to authenticated;
grant select, insert, delete on public.listening_queue to authenticated;
grant select, insert on public.listening_messages to authenticated;

insert into public.site_section_visibility (section_key, is_public)
values ('listen', true) on conflict (section_key) do nothing;

drop policy if exists "Signed-in users see live rooms" on public.listening_rooms;
create policy "Signed-in users see live rooms" on public.listening_rooms
  for select to authenticated using (expires_at > now());
drop policy if exists "Hosts create own rooms" on public.listening_rooms;
create policy "Hosts create own rooms" on public.listening_rooms
  for insert to authenticated with check (host_id = (select auth.uid()));
drop policy if exists "Hosts control own rooms" on public.listening_rooms;
create policy "Hosts control own rooms" on public.listening_rooms
  for update to authenticated
  using (host_id = (select auth.uid()))
  with check (host_id = (select auth.uid()));
drop policy if exists "Hosts end own rooms" on public.listening_rooms;
create policy "Hosts end own rooms" on public.listening_rooms
  for delete to authenticated using (host_id = (select auth.uid()));

drop policy if exists "Signed-in users see queue" on public.listening_queue;
create policy "Signed-in users see queue" on public.listening_queue
  for select to authenticated using (true);
drop policy if exists "Users add own queue items" on public.listening_queue;
create policy "Users add own queue items" on public.listening_queue
  for insert to authenticated with check (added_by = (select auth.uid()));
drop policy if exists "Host or adder removes queue items" on public.listening_queue;
create policy "Host or adder removes queue items" on public.listening_queue
  for delete to authenticated using (
    added_by = (select auth.uid())
    or exists (select 1 from public.listening_rooms r
               where r.code = room_code and r.host_id = (select auth.uid()))
  );

drop policy if exists "Signed-in users see room chat" on public.listening_messages;
create policy "Signed-in users see room chat" on public.listening_messages
  for select to authenticated using (true);
drop policy if exists "Users send own room chat" on public.listening_messages;
create policy "Users send own room chat" on public.listening_messages
  for insert to authenticated with check (sender_id = (select auth.uid()));

-- Realtime for room state, queue and chat (idempotent).
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'listening_rooms') then
    alter publication supabase_realtime add table public.listening_rooms;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'listening_queue') then
    alter publication supabase_realtime add table public.listening_queue;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'listening_messages') then
    alter publication supabase_realtime add table public.listening_messages;
  end if;
end $$;

-- Custom codes: allow 4 or 6 digits (also fixes pre-existing table).
alter table public.listening_rooms drop constraint if exists listening_rooms_code_check;
alter table public.listening_rooms add constraint listening_rooms_code_check
  check (code ~ '^([0-9]{4}|[0-9]{6})$');

drop policy if exists "Expired rooms can be cleared" on public.listening_rooms;
create policy "Expired rooms can be cleared" on public.listening_rooms
  for delete to authenticated using (expires_at <= now());
