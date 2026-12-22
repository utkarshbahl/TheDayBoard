-- Presence expiry + realtime: explicit offline on tab/app close.
-- One session row per open page; user_presence stays the aggregate the
-- site reads. Closing a page leaves its session (pagehide keepalive);
-- the user goes offline only when no other tab/device session is still
-- beating. Heartbeat window is 60s and the leave grace is 5s, matching
-- central PRESENCE.onlineWindowMs / PRESENCE.leaveGraceMs in config.js.
alter table public.user_presence
  add column if not exists is_online boolean not null default false,
  add column if not exists offline_at timestamptz;

update public.user_presence
set is_online = last_seen_at > now() - interval '60 seconds',
    offline_at = case when last_seen_at > now() - interval '60 seconds' then null else last_seen_at end;

create table if not exists public.user_presence_sessions (
  session_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists user_presence_sessions_user_idx
  on public.user_presence_sessions (user_id, ended_at, last_seen_at desc);
alter table public.user_presence_sessions enable row level security;
revoke all on table public.user_presence_sessions from public, anon, authenticated;

-- Realtime: Messages and Admin update the moment a heartbeat/leave lands.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_presence'
  ) then
    alter publication supabase_realtime add table public.user_presence;
  end if;
end $$;

drop function if exists public.touch_user_presence();
create or replace function public.touch_user_presence(p_session_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  if p_session_id is not null then
    insert into public.user_presence_sessions (session_id, user_id, last_seen_at, ended_at)
    values (p_session_id, auth.uid(), now(), null)
    on conflict (session_id) do update
      set last_seen_at = now(), ended_at = null
      where public.user_presence_sessions.user_id = auth.uid();
    delete from public.user_presence_sessions
    where user_id = auth.uid()
      and last_seen_at < now() - interval '1 day';
  end if;
  insert into public.user_presence (user_id, last_seen_at, is_online, offline_at)
  values (auth.uid(), now(), true, null)
  on conflict (user_id) do update
    set last_seen_at = now(), is_online = true, offline_at = null;
end;
$$;
revoke all on function public.touch_user_presence(uuid) from public, anon;
grant execute on function public.touch_user_presence(uuid) to authenticated;

create or replace function public.leave_user_presence(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  still_online boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  update public.user_presence_sessions
  set ended_at = now(), last_seen_at = now()
  where session_id = p_session_id and user_id = auth.uid();

  select exists (
    select 1 from public.user_presence_sessions
    where user_id = auth.uid()
      and ended_at is null
      and last_seen_at > now() - interval '60 seconds'
  ) into still_online;

  if still_online then
    update public.user_presence
    set is_online = true, offline_at = null
    where user_id = auth.uid();
  else
    insert into public.user_presence (user_id, last_seen_at, is_online, offline_at)
    values (auth.uid(), now(), false, now())
    on conflict (user_id) do update
      set last_seen_at = now(), is_online = false, offline_at = now();
  end if;
end;
$$;
revoke all on function public.leave_user_presence(uuid) from public, anon;
grant execute on function public.leave_user_presence(uuid) to authenticated;

-- Admin who-is-online uses the same rule as the site: fresh heartbeat,
-- and either online or inside the 5s navigation grace after a leave.
create or replace function public.admin_online_users()
returns table (user_id uuid, username text, display_name text, last_seen_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
    select up.user_id, p.username, p.display_name, up.last_seen_at
    from public.user_presence up
    left join public.user_profiles p on p.id = up.user_id
    where up.last_seen_at > now() - interval '60 seconds'
      and (up.is_online or up.offline_at > now() - interval '5 seconds')
    order by up.last_seen_at desc;
end;
$$;
revoke all on function public.admin_online_users() from public, anon;
grant execute on function public.admin_online_users() to authenticated;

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
    'onlineNow', (select count(*) from public.user_presence
                  where last_seen_at > now() - interval '60 seconds'
                    and (is_online or offline_at > now() - interval '5 seconds')),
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
