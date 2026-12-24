-- Jam "Queue again" (v374).
-- Recently played items can be re-queued in one tap through the
-- existing listening_queue insert policy (room members only), so no
-- queue policy changes here. This migration adds the Admin toggle
-- and a usage counter (re-queues per IST day plus a lifetime total
-- that is never decremented), following the call-captions pattern.

insert into public.site_settings (key, value) values
  ('jam_queue_again_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day a song was queued again. No user ids.
create table if not exists public.jam_queue_again_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.jam_queue_again_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_jam_queue_again(p_room_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_again_enabled'
               and value = 'false') then
    raise exception 'Queue again is currently turned off';
  end if;
  insert into public.jam_queue_again_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.jam_queue_again_daily.uses + 1;
  perform public.bump_lifetime_stat('jam_queue_again');
end;
$$;
revoke all on function public.record_jam_queue_again(text)
  from public, anon;
grant execute on function public.record_jam_queue_again(text)
  to authenticated;

-- Admin stats: lifetime total never drops; today is the IST day count.
create or replace function public.admin_jam_queue_again_stats()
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
    'queueAgainTotal', public.lifetime_stat('jam_queue_again'),
    'queueAgainToday', coalesce(
      (select uses from public.jam_queue_again_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_jam_queue_again_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_again_stats()
  to authenticated;

notify pgrst, 'reload schema';
