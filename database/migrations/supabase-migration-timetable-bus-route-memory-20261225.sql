-- Academics personal timetable (v406 BIG) + Bus route memory
-- (v406 SMALL). Timetable: own-only classes (subject, weekday
-- 0=Sunday..6=Saturday, start/end time, room); plain-text weekly
-- view on Academics + today line on home. Count-only Admin stats,
-- never shown to anyone else. Route memory itself stays on each
-- device; only anonymous direction-swap counts are recorded.
-- Lifetime counters only ever grow.
insert into public.site_settings (key, value) values
  ('timetable_enabled', 'true'),
  ('bus_route_memory_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.personal_timetable_classes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(trim(subject)) between 1 and 80),
  weekday int not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time,
  room text check (room is null or char_length(trim(room)) between 1 and 40),
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index if not exists personal_timetable_user_idx
  on public.personal_timetable_classes (user_id, weekday, starts_at);

create table if not exists public.timetable_daily (
  day date primary key,
  classes_added bigint not null default 0 check (classes_added >= 0)
);
create table if not exists public.bus_route_memory_daily (
  day date primary key,
  swaps bigint not null default 0 check (swaps >= 0)
);
alter table public.timetable_daily enable row level security;
revoke all on public.timetable_daily from public, anon, authenticated;
alter table public.bus_route_memory_daily enable row level security;
revoke all on public.bus_route_memory_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('timetable_classes_added', 0),
  ('bus_route_swaps', 0)
on conflict (stat_key) do nothing;

alter table public.personal_timetable_classes enable row level security;
revoke all on public.personal_timetable_classes from public, anon;
grant select on public.personal_timetable_classes to authenticated;
revoke insert, update, delete on public.personal_timetable_classes
  from authenticated;
drop policy if exists "Users view own timetable classes"
  on public.personal_timetable_classes;
create policy "Users view own timetable classes"
  on public.personal_timetable_classes
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.timetable_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'timetable_enabled' and value = 'false');
$$;
revoke all on function public.timetable_enabled()
  from public, anon, authenticated;

create or replace function public.bus_route_memory_enabled()
returns boolean language sql stable security definer
set search_path = public as $$
  select not exists (select 1 from public.site_settings
    where key = 'bus_route_memory_enabled' and value = 'false');
$$;
revoke all on function public.bus_route_memory_enabled()
  from public, anon, authenticated;

create or replace function public.timetable_class_json(
  c public.personal_timetable_classes)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'subject', c.subject, 'weekday', c.weekday,
    'startsAt', to_char(c.starts_at, 'HH24:MI'),
    'endsAt', case when c.ends_at is null then null
                   else to_char(c.ends_at, 'HH24:MI') end,
    'room', c.room);
$$;
revoke all on function
  public.timetable_class_json(public.personal_timetable_classes)
  from public, anon, authenticated;

create or replace function public.my_timetable()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', public.timetable_enabled(),
    'classes', coalesce((
      select jsonb_agg(public.timetable_class_json(c)
        order by c.starts_at, c.created_at)
      from public.personal_timetable_classes c
      where c.user_id = me), '[]'::jsonb));
end; $$;

create or replace function public.add_timetable_class(
  p_subject text, p_weekday int, p_starts_at time,
  p_ends_at time default null, p_room text default null)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
  new_row public.personal_timetable_classes;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.timetable_enabled() then
    raise exception 'Timetable is off';
  end if;
  if p_subject is null
     or char_length(trim(p_subject)) not between 1 and 80
     or p_weekday is null or p_weekday not between 0 and 6
     or p_starts_at is null
     or (p_ends_at is not null and p_ends_at <= p_starts_at)
     or (nullif(trim(coalesce(p_room, '')), '') is not null
         and char_length(trim(p_room)) > 40) then
    raise exception 'Invalid class';
  end if;
  insert into public.personal_timetable_classes
    (user_id, subject, weekday, starts_at, ends_at, room)
  values (me, trim(p_subject), p_weekday, p_starts_at, p_ends_at,
    nullif(trim(coalesce(p_room, '')), ''))
  returning * into new_row;
  insert into public.timetable_daily (day, classes_added)
  values (ist_today, 1)
  on conflict (day) do update
    set classes_added = public.timetable_daily.classes_added + 1;
  perform public.bump_lifetime_stat('timetable_classes_added');
  return jsonb_build_object('ok', true,
    'class', public.timetable_class_json(new_row));
end; $$;

-- Deleting always works, even when the feature is off.
create or replace function public.delete_timetable_class(p_class uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare me uuid := (select auth.uid()); changed int;
begin
  if me is null then raise exception 'Sign in required'; end if;
  delete from public.personal_timetable_classes
    where id = p_class and user_id = me;
  get diagnostics changed = row_count;
  if changed = 0 then raise exception 'Only your own classes can be deleted'; end if;
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.admin_timetable_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'timetableClassesAdded',
      public.lifetime_stat('timetable_classes_added'),
    'timetableClassesToday', coalesce((select classes_added
      from public.timetable_daily where day = ist_today), 0),
    'timetableClassesNow',
      (select count(*) from public.personal_timetable_classes),
    'timetablePeopleNow',
      (select count(distinct user_id)
       from public.personal_timetable_classes));
end; $$;

-- Count-only: the route/stop themselves never leave the device.
create or replace function public.record_bus_route_swap()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  me uuid := (select auth.uid());
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if me is null then raise exception 'Sign in required'; end if;
  if not public.bus_route_memory_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.bus_route_memory_daily (day, swaps)
  values (ist_today, 1)
  on conflict (day) do update
    set swaps = public.bus_route_memory_daily.swaps + 1;
  perform public.bump_lifetime_stat('bus_route_swaps');
  return jsonb_build_object('ok', true);
end; $$;

create or replace function public.admin_bus_route_memory_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busRouteSwaps', public.lifetime_stat('bus_route_swaps'),
    'busRouteSwapsToday', coalesce((select swaps
      from public.bus_route_memory_daily where day = ist_today), 0));
end; $$;

revoke all on function
  public.my_timetable(),
  public.add_timetable_class(text, int, time, time, text),
  public.delete_timetable_class(uuid),
  public.admin_timetable_stats(),
  public.record_bus_route_swap(),
  public.admin_bus_route_memory_stats()
  from public, anon;
grant execute on function
  public.my_timetable(),
  public.add_timetable_class(text, int, time, time, text),
  public.delete_timetable_class(uuid),
  public.admin_timetable_stats(),
  public.record_bus_route_swap(),
  public.admin_bus_route_memory_stats()
  to authenticated;
notify pgrst, 'reload schema';
