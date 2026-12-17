-- Course Information catalog sourced from the supplied LNMIIT CIF documents.
-- Run once in Supabase SQL Editor. Course facts and program/semester placements
-- live in these tables so they can be maintained without editing frontend code.

create table if not exists public.course_information (
  id text primary key,
  course_code text not null,
  course_title text not null,
  credits numeric(5,2),
  course_type text not null default '',
  prerequisites text not null default '',
  total_contact_hours text not null default '',
  term_label text not null default '',
  cif_path text not null,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.course_information_offerings (
  course_id text not null references public.course_information(id) on delete cascade,
  program_key text not null,
  semester smallint not null check (semester between 1 and 10),
  primary key (course_id, program_key, semester)
);

create index if not exists course_information_offerings_program_semester_idx
  on public.course_information_offerings(program_key, semester);

alter table public.course_information enable row level security;
alter table public.course_information_offerings enable row level security;
revoke all on public.course_information from anon, authenticated;
revoke all on public.course_information_offerings from anon, authenticated;
grant select on public.course_information, public.course_information_offerings to anon, authenticated;
grant insert, update, delete on public.course_information, public.course_information_offerings to authenticated;

drop policy if exists "Anyone can view active course information" on public.course_information;
create policy "Anyone can view active course information"
  on public.course_information for select to anon, authenticated using (is_active);
drop policy if exists "Admins manage course information" on public.course_information;
create policy "Admins manage course information"
  on public.course_information for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Anyone can view course information offerings" on public.course_information_offerings;
create policy "Anyone can view course information offerings"
  on public.course_information_offerings for select to anon, authenticated using (true);
drop policy if exists "Admins manage course information offerings" on public.course_information_offerings;
create policy "Admins manage course information offerings"
  on public.course_information_offerings for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

insert into public.course_information
  (id, course_code, course_title, credits, course_type, prerequisites, total_contact_hours, term_label, cif_path)
values
  ('basic-electronics-lab', 'EC111L', 'Basic Electronics Lab', 1.5, 'Institute Core', 'None', '42', 'Year 1 · Odd semester', '/assets/course-information/BE%20Lab%20CIF.pdf'),
  ('calculus-ode', 'MTH', 'Calculus and Ordinary Differential Equations', 4, 'Institute Core', 'None', '40 lecture + 12 tutorial hours', 'Year 1 · Odd semester', '/assets/course-information/CIF_CODE.pdf'),
  ('data-structures-algorithms', 'CSE 121', 'Data Structures and Algorithms', 4.5, 'Program Core', 'Programming for Problem Solving (PPS)', '40 lecture + 30 practical hours', 'Year 1 · Even semester', '/assets/course-information/CIF_DSA_NBA_2026.pdf'),
  ('classical-physics', 'Phy 102', 'Classical Physics', 4, 'Core Course', 'Not specified', '40 lecture + 12 tutorial hours', 'Year 1 · Odd semester', '/assets/course-information/CLP_CIF.pdf'),
  ('programming-problem-solving', 'CSE 111', 'Programming for Problem Solving', 4.5, 'ESC', 'Nil', '40 theory + 30 lab hours', 'Year 1 · Odd semester', '/assets/course-information/CSE111%20Programming%20for%20Problem%20Solving%20CIF.pdf'),
  ('discrete-mathematics', 'CSE 219', 'Discrete Mathematics', 3, 'Institute Core', 'NA', '40 hours', 'Year 1 · Even semester', '/assets/course-information/DISMAT%20CIF%202025-26.pdf'),
  ('digital-systems', 'CSE-111', 'Digital Systems', 4, 'Program Core', 'Nil', '40 theory + 24 lab hours', 'Year 1 · Even semester', '/assets/course-information/DSY_CIF.pdf'),
  ('basic-electronics', 'EC111', 'Basic Electronics', 4, 'Program Core', 'Nil', '40 lecture + 16 tutorial hours', 'Year 1 · Odd semester', '/assets/course-information/EC111%20Basic%20Electronics%20CIF.pdf'),
  ('value-education-ethics', 'HSS121', 'Value Education and Ethics', 3, 'Core', 'NA', '40 hours', 'Year 1 · Even semester', '/assets/course-information/HSS121_HVE%20%282025-26%20II%29_CIF.pdf'),
  ('linear-algebra-complex-analysis', 'MTH', 'Linear Algebra and Complex Analysis', 4, 'Institute Core', 'Calculus and Ordinary Differential Equations', '40 lecture + 12 tutorial hours', 'Year 1 · Even semester', '/assets/course-information/Linear%20algebra%20and%20Complex%20Analysis%20-%20CIF.pdf'),
  ('technical-communication-english', 'HS111', 'Technical Communication in English', 3, 'Institute Core', 'None', '40 lecture hours', 'Year 1 · Odd semester', '/assets/course-information/TCE_CIF%202026.pdf')
on conflict (id) do update set
  course_code = excluded.course_code,
  course_title = excluded.course_title,
  credits = excluded.credits,
  course_type = excluded.course_type,
  prerequisites = excluded.prerequisites,
  total_contact_hours = excluded.total_contact_hours,
  term_label = excluded.term_label,
  cif_path = excluded.cif_path,
  updated_at = now();

with offerings(course_id, semester, program_keys) as (
  values
    ('basic-electronics-lab', 1, array['ECE']::text[]),
    ('calculus-ode', 1, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('data-structures-algorithms', 2, array['CSE','CCE','ECE','MME','DUAL CSE','DUAL ECE']::text[]),
    ('classical-physics', 1, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('programming-problem-solving', 1, array['CSE','CCE','ECE','MME','DUAL CSE','DUAL ECE']::text[]),
    ('discrete-mathematics', 2, array['CSE']::text[]),
    ('digital-systems', 2, array['CSE','CCE','DUAL CSE']::text[]),
    ('basic-electronics', 1, array['CSE','CCE','ECE','MME','DUAL CSE','DUAL ECE']::text[]),
    ('value-education-ethics', 2, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('linear-algebra-complex-analysis', 2, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('technical-communication-english', 1, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[])
)
insert into public.course_information_offerings(course_id, program_key, semester)
select offering.course_id, program_key, offering.semester
from offerings offering
cross join lateral unnest(offering.program_keys) as program(program_key)
on conflict do nothing;

-- Correct previously published curriculum codes to the supplied CIF versions.
do $curriculum_code_update$
declare
  current_data jsonb;
  updated_data jsonb;
begin
  select value::jsonb into current_data
  from public.site_settings where key = 'curriculum_data';
  if current_data is null or jsonb_typeof(current_data) <> 'object' or current_data = '{}'::jsonb then return; end if;

  select jsonb_object_agg(branch.key, jsonb_set(branch.value, '{semesters}', coalesce(semesters.value, '[]'::jsonb)))
  into updated_data
  from jsonb_each(current_data) as branch(key, value)
  cross join lateral (
    select jsonb_agg(
      jsonb_set(semester.value, '{courses}', coalesce(courses.value, '[]'::jsonb))
      order by semester.ordinality
    ) as value
    from jsonb_array_elements(branch.value -> 'semesters') with ordinality as semester(value, ordinality)
    cross join lateral (
      select jsonb_agg(
        case
          when course.value ->> 'course' = 'Classical Physics' then jsonb_set(course.value, '{code}', to_jsonb('Phy 102'::text), true)
          when course.value ->> 'course' = 'Calculus and Ordinary Differential Equations' then jsonb_set(course.value, '{code}', to_jsonb('MTH'::text), true)
          when course.value ->> 'course' = 'Programming for Problem Solving' then jsonb_set(course.value, '{code}', to_jsonb('CSE 111'::text), true)
          when course.value ->> 'course' = 'Data Structures and Algorithms' then jsonb_set(course.value, '{code}', to_jsonb('CSE 121'::text), true)
          when course.value ->> 'course' = 'Discrete Mathematics' then jsonb_set(course.value, '{code}', to_jsonb('CSE 219'::text), true)
          when course.value ->> 'course' = 'Digital Systems' then jsonb_set(course.value, '{code}', to_jsonb('CSE-111'::text), true)
          when course.value ->> 'course' = 'Human Values and Ethics' then jsonb_set(course.value, '{code}', to_jsonb('HSS121'::text), true)
          when course.value ->> 'course' = 'Linear Algebra and Complex Analysis' then jsonb_set(course.value, '{code}', to_jsonb('MTH'::text), true)
          else course.value
        end order by course.ordinality
      ) as value
      from jsonb_array_elements(semester.value -> 'courses') with ordinality as course(value, ordinality)
    ) courses
  ) semesters;

  if updated_data is not null then
    update public.site_settings set value = updated_data::text where key = 'curriculum_data';
  end if;
end;
$curriculum_code_update$;

notify pgrst, 'reload schema';
