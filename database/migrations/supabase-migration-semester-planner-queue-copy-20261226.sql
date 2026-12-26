-- Academics semester planner (v453 BIG) + Jam queue export copy
-- text (v453 SMALL). Planner rows are own-only: each person plans
-- their own courses per semester with credits; nobody else can
-- read them and no counts are public. Copy puts the same
-- plain-text playlist the export downloads onto the person's
-- clipboard; only counts of copies and songs copied are
-- recorded, never titles, links or the room code. Lifetime
-- counters only ever grow; no shares/reminders, no public counts.

insert into public.site_settings (key, value) values
  ('semester_planner_enabled', 'true'),
  ('jam_queue_export_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('semester_planner_courses_added', 0),
  ('jam_queue_export_copies', 0),
  ('jam_queue_export_copy_songs', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_semester_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  semester integer not null check (semester between 1 and 12),
  course text not null
    check (char_length(trim(course)) between 1 and 80),
  code text check (code is null
    or char_length(trim(code)) between 1 and 20),
  credits numeric not null check (credits > 0 and credits <= 30),
  created_at timestamptz not null default now()
);
create unique index if not exists academics_semester_courses_own_uniq
  on public.academics_semester_courses
  (user_id, semester, lower(trim(course)));
create index if not exists academics_semester_courses_own_idx
  on public.academics_semester_courses (user_id, semester, course);
alter table public.academics_semester_courses
  enable row level security;
revoke all on public.academics_semester_courses
  from public, anon, authenticated;

create or replace function public.semester_course_json(
  p_row public.academics_semester_courses)
returns jsonb language sql immutable
set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'semester', p_row.semester,
    'course', p_row.course, 'code', p_row.code,
    'credits', p_row.credits, 'createdAt', p_row.created_at);
$$;
revoke all on function
  public.semester_course_json(public.academics_semester_courses)
  from public, anon, authenticated;

create or replace function public.my_semester_courses()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'semester_planner_enabled' and value = 'false'),
    'entries', coalesce((
      select jsonb_agg(public.semester_course_json(c)
        order by c.semester, c.course)
      from public.academics_semester_courses c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_semester_courses() from public, anon;
grant execute on function public.my_semester_courses()
  to authenticated;

create or replace function public.add_semester_course(
  p_semester integer, p_course text, p_code text, p_credits numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_course text := trim(coalesce(p_course, ''));
  v_code text := nullif(trim(coalesce(p_code, '')), '');
  v_row public.academics_semester_courses;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'semester_planner_enabled'
               and value = 'false') then
    raise exception 'Semester planner is currently turned off';
  end if;
  if p_semester is null or p_semester not between 1 and 12
     or char_length(v_course) not between 1 and 80
     or (v_code is not null and char_length(v_code) > 20)
     or p_credits is null or p_credits <= 0 or p_credits > 30 then
    raise exception 'Enter a semester, course and valid credits';
  end if;
  insert into public.academics_semester_courses
    (user_id, semester, course, code, credits)
  values (v_me, p_semester, v_course, v_code, p_credits)
  returning * into v_row;
  perform public.bump_lifetime_stat('semester_planner_courses_added');
  perform public.bump_daily_stat('semester_planner_courses_added');
  return jsonb_build_object(
    'entry', public.semester_course_json(v_row));
end;
$$;
revoke all on function
  public.add_semester_course(integer, text, text, numeric)
  from public, anon;
grant execute on function
  public.add_semester_course(integer, text, text, numeric)
  to authenticated;

-- Deleting your own planned courses always works, even if off.
create or replace function public.delete_semester_course(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.academics_semester_courses
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_semester_course(uuid)
  from public, anon;
grant execute on function public.delete_semester_course(uuid)
  to authenticated;

create or replace function public.admin_semester_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'semesterPlannerPeopleNow', (select count(distinct user_id)
      from public.academics_semester_courses),
    'semesterPlannerCoursesNow', (select count(*)
      from public.academics_semester_courses),
    'semesterPlannerSemestersNow',
      (select count(distinct (user_id, semester))
       from public.academics_semester_courses),
    'semesterPlannerCoursesAdded',
      public.lifetime_stat('semester_planner_courses_added'),
    'semesterPlannerCoursesAddedToday',
      public.daily_stat('semester_planner_courses_added'));
end;
$$;
revoke all on function public.admin_semester_planner_stats()
  from public, anon;
grant execute on function public.admin_semester_planner_stats()
  to authenticated;

create or replace function public.record_jam_queue_export_copy(
  p_room_code text, p_songs integer)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_songs bigint := greatest(coalesce(p_songs, 0), 0);
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.is_listening_member(p_room_code) then
    raise exception 'Join the room first';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_export_copy_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_queue_export_copies');
  perform public.bump_daily_stat('jam_queue_export_copies');
  perform public.bump_lifetime_stat(
    'jam_queue_export_copy_songs', v_songs);
  perform public.bump_daily_stat(
    'jam_queue_export_copy_songs', now(), v_songs);
end;
$$;
revoke all on function
  public.record_jam_queue_export_copy(text, integer)
  from public, anon;
grant execute on function
  public.record_jam_queue_export_copy(text, integer)
  to authenticated;

create or replace function public.admin_jam_queue_export_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueExportCopies',
      public.lifetime_stat('jam_queue_export_copies'),
    'jamQueueExportCopiesToday',
      public.daily_stat('jam_queue_export_copies'),
    'jamQueueExportCopySongs',
      public.lifetime_stat('jam_queue_export_copy_songs'),
    'jamQueueExportCopySongsToday',
      public.daily_stat('jam_queue_export_copy_songs'));
end;
$$;
revoke all on function public.admin_jam_queue_export_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_export_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
