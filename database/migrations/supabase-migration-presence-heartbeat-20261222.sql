-- Presence fix: server-stamped heartbeat (device clock skew can no longer
-- make an online user look offline) + Admin who-is-online list.
-- Online window is 120s (central PRESENCE.onlineWindowMs in config.js).
create or replace function public.touch_user_presence()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;
  insert into public.user_presence (user_id, last_seen_at)
  values (auth.uid(), now())
  on conflict (user_id) do update set last_seen_at = now();
end;
$$;
revoke all on function public.touch_user_presence() from public, anon;
grant execute on function public.touch_user_presence() to authenticated;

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
    where up.last_seen_at > now() - interval '120 seconds'
    order by up.last_seen_at desc;
end;
$$;
revoke all on function public.admin_online_users() from public, anon;
grant execute on function public.admin_online_users() to authenticated;

-- Admin Overview Online now count uses the same 120s window.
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
    'onlineNow', (select count(*) from public.user_presence where last_seen_at > now() - interval '120 seconds'),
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
