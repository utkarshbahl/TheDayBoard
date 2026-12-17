-- Remove the CIF course-information tables and restore the curriculum codes
-- that were stored before the CIF import, when they still match CIF values.

drop table if exists public.course_information_offerings;
drop table if exists public.course_information;

do $restore_curriculum_codes$
declare
  current_data jsonb;
  restored_data jsonb;
begin
  select value::jsonb into current_data
  from public.site_settings
  where key = 'curriculum_data';

  if current_data is null or jsonb_typeof(current_data) <> 'object' or current_data = '{}'::jsonb then
    return;
  end if;

  select jsonb_object_agg(
    branch.key,
    jsonb_set(branch.value, '{semesters}', coalesce(semesters.value, '[]'::jsonb))
  )
  into restored_data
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
          when course.value ->> 'course' = 'Classical Physics' and course.value ->> 'code' = 'Phy 102'
            then jsonb_set(course.value, '{code}', to_jsonb('PH111'::text), true)
          when course.value ->> 'course' = 'Calculus and Ordinary Differential Equations' and course.value ->> 'code' = 'MTH'
            then jsonb_set(course.value, '{code}', to_jsonb('MT111'::text), true)
          when course.value ->> 'course' = 'Programming for Problem Solving' and course.value ->> 'code' = 'CSE 111'
            then jsonb_set(course.value, '{code}', to_jsonb('CS111'::text), true)
          when course.value ->> 'course' = 'Data Structures and Algorithms' and course.value ->> 'code' = 'CSE 121'
            then jsonb_set(course.value, '{code}', to_jsonb('CS121'::text), true)
          when course.value ->> 'course' = 'Discrete Mathematics' and course.value ->> 'code' = 'CSE 219'
            then jsonb_set(course.value, '{code}', to_jsonb('CS124'::text), true)
          when course.value ->> 'course' = 'Digital Systems' and course.value ->> 'code' = 'CSE-111'
            then jsonb_set(course.value, '{code}', to_jsonb('CS123'::text), true)
          when course.value ->> 'course' = 'Human Values and Ethics' and course.value ->> 'code' = 'HSS121'
            then jsonb_set(course.value, '{code}', to_jsonb('HS121'::text), true)
          when course.value ->> 'course' = 'Linear Algebra and Complex Analysis' and course.value ->> 'code' = 'MTH'
            then jsonb_set(course.value, '{code}', to_jsonb('MT121'::text), true)
          else course.value
        end
        order by course.ordinality
      ) as value
      from jsonb_array_elements(semester.value -> 'courses') with ordinality as course(value, ordinality)
    ) as courses
  ) as semesters;

  if restored_data is not null then
    update public.site_settings
    set value = restored_data::text
    where key = 'curriculum_data';
  end if;
end;
$restore_curriculum_codes$;

notify pgrst, 'reload schema';
