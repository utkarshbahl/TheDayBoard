-- App download counter (Android APK served by api/android-app.js).
-- One row per platform; the API route increments via service role only,
-- Admin reads via an admin-checked RPC. No public read/write.
create table if not exists public.app_download_counts (
  platform text primary key,
  downloads bigint not null default 0 check (downloads >= 0),
  last_downloaded_at timestamptz
);

alter table public.app_download_counts enable row level security;
-- No policies: anon/authenticated get nothing directly. Service role
-- bypasses RLS for the increment; Admin uses the RPC below.

insert into public.app_download_counts (platform, downloads)
values ('android', 0)
on conflict (platform) do nothing;

create or replace function public.record_app_download(p_platform text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  total bigint;
begin
  if p_platform is null or p_platform !~ '^[a-z][a-z0-9_-]{0,31}$' then
    raise exception 'Invalid platform';
  end if;
  insert into public.app_download_counts (platform, downloads, last_downloaded_at)
  values (p_platform, 1, now())
  on conflict (platform) do update
    set downloads = public.app_download_counts.downloads + 1,
        last_downloaded_at = now()
  returning downloads into total;
  return total;
end;
$$;

revoke all on function public.record_app_download(text) from public, anon, authenticated;
grant execute on function public.record_app_download(text) to service_role;

create or replace function public.admin_app_download_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'platform', platform,
           'downloads', downloads,
           'last_downloaded_at', last_downloaded_at
         ) order by platform), '[]'::jsonb)
    into result
    from public.app_download_counts;
  return result;
end;
$$;

revoke all on function public.admin_app_download_stats() from public, anon;
grant execute on function public.admin_app_download_stats() to authenticated;

-- One-call Admin counts for the Overview (all admin-checked).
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
    'pushDevices', (select count(*) from public.push_subscriptions),
    'activeJamRooms', (select count(*) from public.listening_rooms where expires_at > now()),
    'messagesToday', (select count(*) from public.direct_messages
                       where deleted_at is null
                         and (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'gamesPlaysToday', (select count(*) from public.game_events
                         where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'lostFoundOpen', (select count(*) from public.lost_found_items where status = 'approved'),
    'busLiveNow', (select count(*) from public.bus_live_shares where expires_at > now())
  );
end;
$$;

revoke all on function public.admin_site_counts() from public, anon;
grant execute on function public.admin_site_counts() to authenticated;
