-- Academics attendance tracker (v419 BIG) + Games hub search
-- (v419 SMALL). Attendance is own-only: each person keeps their own
-- subjects with present/absent counts; nobody else can read it and
-- no counts are public. Hub search records counts only, never the
-- query text.

insert into public.site_settings (key, value) values
  ('attendance_enabled', 'true'),
  ('games_hub_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.attendance_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(trim(subject)) between 1 and 80),
  present integer not null default 0 check (present between 0 and 10000),
  absent integer not null default 0 check (absent between 0 and 10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists attendance_subjects_own_subject_idx
  on public.attendance_subjects (user_id, lower(trim(subject)));
alter table public.attendance_subjects enable row level security;
revoke all on public.attendance_subjects from public, anon, authenticated;

create table if not exists public.attendance_daily (
  day date primary key,
  marks bigint not null default 0 check (marks >= 0)
);
alter table public.attendance_daily enable row level security;
revoke all on public.attendance_daily from public, anon, authenticated;

create table if not exists public.games_hub_search_daily (
  day date primary key,
  searches bigint not null default 0 check (searches >= 0)
);
alter table public.games_hub_search_daily enable row level security;
revoke all on public.games_hub_search_daily
  from public, anon, authenticated;

create or replace function public.my_attendance()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'attendance_enabled' and value = 'false'),
    'subjects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'subject', subject,
        'present', present, 'absent', absent) order by subject)
      from public.attendance_subjects where user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_attendance() from public, anon;
grant execute on function public.my_attendance() to authenticated;

create or replace function public.add_attendance_subject(
  p_subject text, p_present integer default 0,
  p_absent integer default 0)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_row public.attendance_subjects;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'attendance_enabled' and value = 'false') then
    raise exception 'Attendance tracker is currently turned off';
  end if;
  if char_length(v_subject) not between 1 and 80 then
    raise exception 'Enter a subject';
  end if;
  if coalesce(p_present, -1) not between 0 and 10000
     or coalesce(p_absent, -1) not between 0 and 10000 then
    raise exception 'Counts must be between 0 and 10000';
  end if;
  if (select count(*) from public.attendance_subjects
      where user_id = v_me) >= 40 then
    raise exception 'Subject list is full';
  end if;
  insert into public.attendance_subjects
    (user_id, subject, present, absent)
  values (v_me, v_subject, p_present, p_absent)
  returning * into v_row;
  perform public.bump_lifetime_stat('attendance_subjects_added');
  return jsonb_build_object('subject', jsonb_build_object(
    'id', v_row.id, 'subject', v_row.subject,
    'present', v_row.present, 'absent', v_row.absent));
end;
$$;
revoke all on function public.add_attendance_subject(text, integer, integer)
  from public, anon;
grant execute on function
  public.add_attendance_subject(text, integer, integer) to authenticated;

-- Mark one class present/absent (+1), or undo a mistap (-1, never
-- below zero). Only the owner can mark their own subject.
create or replace function public.mark_attendance(
  p_subject_id uuid, p_kind text, p_delta integer default 1)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.attendance_subjects;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'attendance_enabled' and value = 'false') then
    raise exception 'Attendance tracker is currently turned off';
  end if;
  if p_kind not in ('present', 'absent') or p_delta not in (1, -1) then
    raise exception 'Pick present or absent';
  end if;
  update public.attendance_subjects set
    present = case when p_kind = 'present'
      then least(10000, greatest(0, present + p_delta)) else present end,
    absent = case when p_kind = 'absent'
      then least(10000, greatest(0, absent + p_delta)) else absent end,
    updated_at = now()
  where id = p_subject_id and user_id = v_me
  returning * into v_row;
  if not found then raise exception 'Subject not found'; end if;
  if p_delta = 1 then
    insert into public.attendance_daily (day, marks)
    values ((now() at time zone 'Asia/Kolkata')::date, 1)
    on conflict (day) do update
      set marks = public.attendance_daily.marks + 1;
    perform public.bump_lifetime_stat('attendance_marks');
  end if;
  return jsonb_build_object('subject', jsonb_build_object(
    'id', v_row.id, 'subject', v_row.subject,
    'present', v_row.present, 'absent', v_row.absent));
end;
$$;
revoke all on function public.mark_attendance(uuid, text, integer)
  from public, anon;
grant execute on function public.mark_attendance(uuid, text, integer)
  to authenticated;

-- Deleting your own subject always works, even if attendance is off.
create or replace function public.delete_attendance_subject(
  p_subject_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.attendance_subjects
   where id = p_subject_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_attendance_subject(uuid)
  from public, anon;
grant execute on function public.delete_attendance_subject(uuid)
  to authenticated;

create or replace function public.admin_attendance_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'attendancePeopleNow', (select count(distinct user_id)
      from public.attendance_subjects),
    'attendanceSubjectsNow',
      (select count(*) from public.attendance_subjects),
    'attendanceSubjectsAdded',
      public.lifetime_stat('attendance_subjects_added'),
    'attendanceMarks', public.lifetime_stat('attendance_marks'),
    'attendanceMarksToday', coalesce((select marks
      from public.attendance_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_attendance_stats() from public, anon;
grant execute on function public.admin_attendance_stats() to authenticated;

create or replace function public.record_games_hub_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'games_hub_search_enabled'
               and value = 'false') then
    raise exception 'Games hub search is currently turned off';
  end if;
  insert into public.games_hub_search_daily (day, searches)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set searches = public.games_hub_search_daily.searches + 1;
  perform public.bump_lifetime_stat('games_hub_searches');
end;
$$;
revoke all on function public.record_games_hub_search() from public;
grant execute on function public.record_games_hub_search()
  to anon, authenticated;

create or replace function public.admin_games_hub_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gamesHubSearches', public.lifetime_stat('games_hub_searches'),
    'gamesHubSearchesToday', coalesce((select searches
      from public.games_hub_search_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_games_hub_search_stats()
  from public, anon;
grant execute on function public.admin_games_hub_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
