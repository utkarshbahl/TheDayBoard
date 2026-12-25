-- Jam queue Play next (v397).
-- Any member can tap Play next on a queued song: that one song
-- plays after the current one, overriding queue voting for that
-- song only. After it plays, the most-voted song is next again.
-- One designated song per room; tapping Play next on another song
-- replaces it. The flag lives on the queue row, so it clears
-- itself when the song is played or removed, and existing queue
-- realtime/RLS carries it to everyone in the room. Writes go
-- through the RPC only (member + toggle checked server-side);
-- the Admin toggle off hides the button and clients ignore a
-- set flag. Usage counted per IST day plus a lifetime total
-- that is never decremented, following the v392 pattern.

insert into public.site_settings (key, value) values
  ('jam_queue_play_next_enabled', 'true')
on conflict (key) do nothing;

alter table public.listening_queue
  add column if not exists play_next_at timestamptz,
  add column if not exists play_next_by uuid,
  add column if not exists play_next_by_name text
    check (play_next_by_name is null
      or char_length(play_next_by_name) between 1 and 80);

create index if not exists listening_queue_play_next_idx
  on public.listening_queue (room_code)
  where play_next_at is not null;

-- One row per IST day a Play next was set. No user ids.
create table if not exists public.jam_queue_play_next_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.jam_queue_play_next_daily enable row level security;
revoke all on public.jam_queue_play_next_daily from public, anon, authenticated;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.jam_queue_play_next(p_queue_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room_code text;
  v_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_play_next_enabled'
               and value = 'false') then
    raise exception 'Play next is currently turned off';
  end if;
  select room_code into v_room_code
  from public.listening_queue where id = p_queue_id;
  if v_room_code is null then
    raise exception 'That song is no longer in the queue';
  end if;
  if not public.is_listening_member(v_room_code) then
    raise exception 'Join the room first';
  end if;
  select '@' || username into v_name
  from public.user_profiles where id = (select auth.uid());
  -- One designated song per room: clear any previous pick first.
  update public.listening_queue
  set play_next_at = null, play_next_by = null, play_next_by_name = null
  where room_code = v_room_code and play_next_at is not null
    and id <> p_queue_id;
  update public.listening_queue
  set play_next_at = now(),
      play_next_by = (select auth.uid()),
      play_next_by_name = v_name
  where id = p_queue_id;
  insert into public.jam_queue_play_next_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.jam_queue_play_next_daily.uses + 1;
  perform public.bump_lifetime_stat('jam_queue_play_nexts');
end;
$$;
revoke all on function public.jam_queue_play_next(uuid)
  from public, anon;
grant execute on function public.jam_queue_play_next(uuid)
  to authenticated;

-- Admin stats: lifetime total never drops; today is the IST day
-- count; now counts designated songs still waiting in queues.
create or replace function public.admin_jam_queue_play_next_stats()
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
    'playNextTotal', public.lifetime_stat('jam_queue_play_nexts'),
    'playNextToday', coalesce(
      (select uses from public.jam_queue_play_next_daily
       where day = ist_today), 0),
    'playNextNow', (
      select count(*) from public.listening_queue
      where play_next_at is not null),
    'roomsWithPlayNextNow', (
      select count(distinct room_code) from public.listening_queue
      where play_next_at is not null)
  );
end;
$$;
revoke all on function public.admin_jam_queue_play_next_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_play_next_stats()
  to authenticated;

notify pgrst, 'reload schema';
