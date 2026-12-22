-- Sitewide online/offline presence: one heartbeat row per user.
create table if not exists public.user_presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_seen_at timestamptz not null default now()
);
alter table public.user_presence enable row level security;
drop policy if exists "presence read authenticated" on public.user_presence;
create policy "presence read authenticated" on public.user_presence
  for select to authenticated using (true);
drop policy if exists "presence write own" on public.user_presence;
create policy "presence write own" on public.user_presence
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "presence update own" on public.user_presence;
create policy "presence update own" on public.user_presence
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Admin Overview counts gain Online now (heartbeat inside 90s).
create or replace function public.admin_site_counts()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'appDownloads', coalesce((select sum(downloads) from public.app_download_counts), 0),
    'androidDownloads', coalesce((select downloads from public.app_download_counts where platform = 'android'), 0),
    'onlineNow', (select count(*) from public.user_presence where last_seen_at > now() - interval '90 seconds'),
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'messagesToday', (select count(*) from public.direct_messages
                       where deleted_at is null
                         and (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'callsToday', (select count(*) from public.direct_calls
                    where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'callsLive', (select count(*) from public.direct_calls where status in ('ringing', 'accepted')),
    'gamesPlaysToday', (select count(*) from public.game_events
                         where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end;
$$;
revoke all on function public.admin_site_counts() from public, anon;
grant execute on function public.admin_site_counts() to authenticated;
