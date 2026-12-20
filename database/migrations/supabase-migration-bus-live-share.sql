-- Bus Live Share: one live row per sharing rider, no history.
create table if not exists public.bus_live_shares (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  route text not null check (char_length(route) between 1 and 80),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision,
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at <= now() + interval '2 hours')
);
alter table public.bus_live_shares enable row level security;
grant select, insert, update, delete on public.bus_live_shares to authenticated;

insert into public.site_section_visibility (section_key, is_public)
values ('bus-live', true) on conflict (section_key) do nothing;

drop policy if exists "Signed-in users see live bus shares" on public.bus_live_shares;
create policy "Signed-in users see live bus shares" on public.bus_live_shares
  for select to authenticated using (expires_at > now());

drop policy if exists "Riders insert own live share" on public.bus_live_shares;
create policy "Riders insert own live share" on public.bus_live_shares
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "Riders update own live share" on public.bus_live_shares;
create policy "Riders update own live share" on public.bus_live_shares
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Riders delete own live share" on public.bus_live_shares;
create policy "Riders delete own live share" on public.bus_live_shares
  for delete to authenticated using (user_id = (select auth.uid()));
