-- Jam sleep timer (v392).
-- Any member can set 15/30/60 minutes (or off) in the Jam
-- controls. The deadline lives on the room row so everyone sees
-- the same countdown through the existing listening_rooms update
-- policy (members can already play/pause/seek), so no room policy
-- changes here. Only the setter's own device pauses the room when
-- the timer ends, and only while they are still in the room; if
-- they have left, playback honestly keeps going. This migration
-- adds the room columns, the Admin toggle and a usage counter
-- (timers set per IST day plus a lifetime total that is never
-- decremented), following the Jam play-again (v386) pattern.

insert into public.site_settings (key, value) values
  ('jam_sleep_timer_enabled', 'true')
on conflict (key) do nothing;

alter table public.listening_rooms
  add column if not exists sleep_timer_ends_at timestamptz,
  add column if not exists sleep_timer_set_by uuid,
  add column if not exists sleep_timer_set_by_name text,
  add column if not exists sleep_timer_minutes integer;

-- One row per IST day a sleep timer was set. No user ids.
create table if not exists public.jam_sleep_timer_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.jam_sleep_timer_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_jam_sleep_timer(
  p_room_code text, p_minutes integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if p_minutes not in (15, 30, 60) then
    raise exception 'Sleep timer must be 15, 30 or 60 minutes';
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_sleep_timer_enabled'
               and value = 'false') then
    raise exception 'Sleep timer is currently turned off';
  end if;
  insert into public.jam_sleep_timer_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.jam_sleep_timer_daily.uses + 1;
  perform public.bump_lifetime_stat('jam_sleep_timers');
end;
$$;
revoke all on function public.record_jam_sleep_timer(text, integer)
  from public, anon;
grant execute on function public.record_jam_sleep_timer(text, integer)
  to authenticated;

-- Admin stats: lifetime total never drops; today is the IST day
-- count; active now counts rooms whose timer has not ended yet.
create or replace function public.admin_jam_sleep_timer_stats()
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
    'sleepTimerTotal', public.lifetime_stat('jam_sleep_timers'),
    'sleepTimerToday', coalesce(
      (select uses from public.jam_sleep_timer_daily where day = ist_today), 0),
    'sleepTimerActiveNow', (
      select count(*) from public.listening_rooms
      where sleep_timer_ends_at > now())
  );
end;
$$;
revoke all on function public.admin_jam_sleep_timer_stats()
  from public, anon;
grant execute on function public.admin_jam_sleep_timer_stats()
  to authenticated;

notify pgrst, 'reload schema';
