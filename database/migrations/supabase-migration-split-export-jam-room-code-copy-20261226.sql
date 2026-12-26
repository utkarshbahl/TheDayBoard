-- Split export CSV (v425 BIG) + Jam room code copy (v425 SMALL).
-- The CSV is built on the person's device from their own expense
-- list; only a count of exports is recorded here, never titles or
-- amounts. Copying a room code copies plain text on the device;
-- only a count of copies is recorded, never the code. No public
-- counts.

insert into public.site_settings (key, value) values
  ('split_export_enabled', 'true'),
  ('jam_room_code_copy_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.split_export_daily (
  day date primary key,
  exports bigint not null default 0 check (exports >= 0)
);
alter table public.split_export_daily enable row level security;
revoke all on public.split_export_daily from public, anon, authenticated;

create table if not exists public.jam_room_code_copy_daily (
  day date primary key,
  copies bigint not null default 0 check (copies >= 0)
);
alter table public.jam_room_code_copy_daily enable row level security;
revoke all on public.jam_room_code_copy_daily from public, anon, authenticated;

create or replace function public.record_split_export()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_export_enabled', 'split_enabled')
               and value = 'false') then
    raise exception 'Export is currently turned off';
  end if;
  insert into public.split_export_daily (day, exports)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set exports = public.split_export_daily.exports + 1;
  perform public.bump_lifetime_stat('split_exports');
end;
$$;
revoke all on function public.record_split_export() from public, anon;
grant execute on function public.record_split_export() to authenticated;

create or replace function public.admin_split_export_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitExports', public.lifetime_stat('split_exports'),
    'splitExportsToday', coalesce((select exports
      from public.split_export_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_split_export_stats() from public, anon;
grant execute on function public.admin_split_export_stats() to authenticated;

create or replace function public.record_jam_room_code_copy(
  p_room_code text)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_room_code_copy_enabled'
               and value = 'false') then
    raise exception 'Room code copy is currently turned off';
  end if;
  if not exists (
    select 1 from public.listening_members m
    where m.room_code = p_room_code and m.user_id = v_me
  ) then
    raise exception 'Room not found';
  end if;
  insert into public.jam_room_code_copy_daily (day, copies)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set copies = public.jam_room_code_copy_daily.copies + 1;
  perform public.bump_lifetime_stat('jam_room_code_copies');
end;
$$;
revoke all on function public.record_jam_room_code_copy(text) from public, anon;
grant execute on function public.record_jam_room_code_copy(text) to authenticated;

create or replace function public.admin_jam_room_code_copy_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamRoomCodeCopies', public.lifetime_stat('jam_room_code_copies'),
    'jamRoomCodeCopiesToday', coalesce((select copies
      from public.jam_room_code_copy_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_jam_room_code_copy_stats() from public, anon;
grant execute on function public.admin_jam_room_code_copy_stats() to authenticated;
