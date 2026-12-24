-- Academic Dates "Add to my calendar" .ics download (v376).
-- The Dates page is public, so the record RPC is callable by anon and
-- authenticated users; it only bumps counters (no personal data) and
-- is blocked when the Admin toggle is off. Lifetime total is never
-- decremented. Follows the jam queue-again (v374) pattern.

insert into public.site_settings (key, value) values
  ('dates_calendar_download_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day the calendar was downloaded. No user ids.
create table if not exists public.dates_calendar_download_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.dates_calendar_download_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_dates_calendar_download()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'dates_calendar_download_enabled'
               and value = 'false') then
    raise exception 'Calendar download is currently turned off';
  end if;
  insert into public.dates_calendar_download_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.dates_calendar_download_daily.uses + 1;
  perform public.bump_lifetime_stat('dates_calendar_downloads');
end;
$$;
revoke all on function public.record_dates_calendar_download()
  from public;
grant execute on function public.record_dates_calendar_download()
  to anon, authenticated;

-- Admin stats: lifetime total never drops; today is the IST day count.
create or replace function public.admin_dates_calendar_stats()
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
    'calendarDownloadsTotal', public.lifetime_stat('dates_calendar_downloads'),
    'calendarDownloadsToday', coalesce(
      (select uses from public.dates_calendar_download_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_dates_calendar_stats()
  from public, anon;
grant execute on function public.admin_dates_calendar_stats()
  to authenticated;

notify pgrst, 'reload schema';
