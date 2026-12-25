-- Split settle-up summary share (v384).
-- The Split & Spend page works signed out too, so the record RPC is callable by
-- anon and authenticated users; it only bumps counters (no personal
-- data) and is blocked when the Admin toggle is off. Lifetime total
-- is never decremented. Follows the Clubs share (v383) pattern.

insert into public.site_settings (key, value) values
  ('split_share_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day a settle-up summary was shared. No user ids.
create table if not exists public.split_share_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.split_share_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_split_share()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'split_share_enabled'
               and value = 'false') then
    raise exception 'Settle-up share is currently turned off';
  end if;
  insert into public.split_share_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.split_share_daily.uses + 1;
  perform public.bump_lifetime_stat('split_shares');
end;
$$;
revoke all on function public.record_split_share()
  from public;
grant execute on function public.record_split_share()
  to anon, authenticated;

-- Admin stats: lifetime total never drops; today is the IST day count.
create or replace function public.admin_split_share_stats()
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
    'splitSharesTotal', public.lifetime_stat('split_shares'),
    'splitSharesToday', coalesce(
      (select uses from public.split_share_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_split_share_stats()
  from public, anon;
grant execute on function public.admin_split_share_stats()
  to authenticated;

notify pgrst, 'reload schema';
