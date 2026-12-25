-- Bus share next buses (v381).
-- The Bus page is public, so the record RPC is callable by
-- anon and authenticated users; it only bumps counters (no personal
-- data) and is blocked when the Admin toggle is off. Lifetime total
-- is never decremented. Follows the Mess menu share (v380) pattern.

insert into public.site_settings (key, value) values
  ('bus_share_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day the next buses were shared. No user ids.
create table if not exists public.bus_share_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.bus_share_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_bus_share()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'bus_share_enabled'
               and value = 'false') then
    raise exception 'Bus share is currently turned off';
  end if;
  insert into public.bus_share_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.bus_share_daily.uses + 1;
  perform public.bump_lifetime_stat('bus_shares');
end;
$$;
revoke all on function public.record_bus_share()
  from public;
grant execute on function public.record_bus_share()
  to anon, authenticated;

-- Admin stats: lifetime total never drops; today is the IST day count.
create or replace function public.admin_bus_share_stats()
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
    'busSharesTotal', public.lifetime_stat('bus_shares'),
    'busSharesToday', coalesce(
      (select uses from public.bus_share_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_bus_share_stats()
  from public, anon;
grant execute on function public.admin_bus_share_stats()
  to authenticated;

notify pgrst, 'reload schema';
