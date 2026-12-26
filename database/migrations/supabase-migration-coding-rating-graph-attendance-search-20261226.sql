-- Coding rating graph (v430 BIG) + Attendance subject search
-- (v430 SMALL). Snapshots are private own-only rows (one per IST
-- day); Admin sees counts only, never anyone's ratings or
-- subjects, and no counts are public. Searches are count-only.

insert into public.site_settings (key, value) values
  ('coding_rating_graph_enabled', 'true'),
  ('attendance_subject_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.coding_rating_snapshots (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  cf_rating integer check (cf_rating between 0 and 5000),
  lc_rating integer check (lc_rating between 0 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, day),
  check (cf_rating is not null or lc_rating is not null)
);
alter table public.coding_rating_snapshots enable row level security;
revoke all on public.coding_rating_snapshots
  from public, anon, authenticated;

create table if not exists public.coding_rating_graph_daily (
  day date primary key,
  snapshots bigint not null default 0 check (snapshots >= 0)
);
alter table public.coding_rating_graph_daily enable row level security;
revoke all on public.coding_rating_graph_daily
  from public, anon, authenticated;

create table if not exists public.attendance_subject_search_daily (
  day date primary key,
  searches bigint not null default 0 check (searches >= 0)
);
alter table public.attendance_subject_search_daily
  enable row level security;
revoke all on public.attendance_subject_search_daily
  from public, anon, authenticated;

create or replace function public.coding_rating_history_json(p_me uuid)
returns jsonb language sql stable security definer
set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'day', s.day, 'cfRating', s.cf_rating, 'lcRating', s.lc_rating)
    order by s.day), '[]'::jsonb)
  from public.coding_rating_snapshots s where s.user_id = p_me;
$$;
revoke all on function public.coding_rating_history_json(uuid)
  from public, anon, authenticated;

create or replace function public.my_coding_rating_history()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'coding_rating_graph_enabled' and value = 'false'),
    'snapshots', public.coding_rating_history_json(v_me));
end;
$$;
revoke all on function public.my_coding_rating_history()
  from public, anon;
grant execute on function public.my_coding_rating_history()
  to authenticated;

create or replace function public.record_coding_rating_snapshot(
  p_cf_rating integer, p_lc_rating integer)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_existing public.coding_rating_snapshots;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_rating_graph_enabled'
               and value = 'false') then
    raise exception 'Rating graph is currently turned off';
  end if;
  if (p_cf_rating is null and p_lc_rating is null)
     or (p_cf_rating is not null and p_cf_rating not between 0 and 5000)
     or (p_lc_rating is not null and p_lc_rating not between 0 and 5000) then
    raise exception 'Check the ratings and try again';
  end if;
  select * into v_existing from public.coding_rating_snapshots
    where user_id = v_me and day = v_day;
  if found and v_existing.cf_rating is not distinct from p_cf_rating
     and v_existing.lc_rating is not distinct from p_lc_rating then
    return jsonb_build_object(
      'snapshots', public.coding_rating_history_json(v_me));
  end if;
  insert into public.coding_rating_snapshots
    (user_id, day, cf_rating, lc_rating)
  values (v_me, v_day, p_cf_rating, p_lc_rating)
  on conflict (user_id, day) do update
    set cf_rating = excluded.cf_rating,
        lc_rating = excluded.lc_rating,
        updated_at = now();
  insert into public.coding_rating_graph_daily (day, snapshots)
  values (v_day, 1)
  on conflict (day) do update
    set snapshots = public.coding_rating_graph_daily.snapshots + 1;
  perform public.bump_lifetime_stat('coding_rating_snapshots');
  return jsonb_build_object(
    'snapshots', public.coding_rating_history_json(v_me));
end;
$$;
revoke all on function
  public.record_coding_rating_snapshot(integer, integer)
  from public, anon;
grant execute on function
  public.record_coding_rating_snapshot(integer, integer)
  to authenticated;

create or replace function public.admin_coding_rating_graph_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'ratingGraphPeopleNow', (select count(distinct user_id)
      from public.coding_rating_snapshots),
    'ratingSnapshotsNow', (select count(*)
      from public.coding_rating_snapshots),
    'ratingSnapshotsRecorded',
      public.lifetime_stat('coding_rating_snapshots'),
    'ratingSnapshotsToday', coalesce((select snapshots
      from public.coding_rating_graph_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_coding_rating_graph_stats()
  from public, anon;
grant execute on function public.admin_coding_rating_graph_stats()
  to authenticated;

create or replace function public.record_attendance_subject_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'attendance_subject_search_enabled'
               and value = 'false') then
    return;
  end if;
  insert into public.attendance_subject_search_daily (day, searches)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set searches = public.attendance_subject_search_daily.searches + 1;
  perform public.bump_lifetime_stat('attendance_subject_searches');
end;
$$;
revoke all on function public.record_attendance_subject_search()
  from public, anon;
grant execute on function public.record_attendance_subject_search()
  to authenticated;

create or replace function public.admin_attendance_subject_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'attendanceSubjectSearches',
      public.lifetime_stat('attendance_subject_searches'),
    'attendanceSubjectSearchesToday', coalesce((select searches
      from public.attendance_subject_search_daily
      where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_attendance_subject_search_stats()
  from public, anon;
grant execute on function public.admin_attendance_subject_search_stats()
  to authenticated;
