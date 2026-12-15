-- Run once in the Supabase SQL Editor to allow marks setups for semesters 9 and 10.
alter table public.course_mark_schemes
  drop constraint if exists course_mark_schemes_semester_check;

alter table public.course_mark_schemes
  add constraint course_mark_schemes_semester_check
  check (semester between 1 and 10);
