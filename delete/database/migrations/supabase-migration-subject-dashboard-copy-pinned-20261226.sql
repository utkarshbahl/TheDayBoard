-- Academics subject dashboard (v527 BIG) + Messages copy pinned
-- (v527 SMALL). The dashboard combines the caller's own existing
-- Academics data per subject (attendance, marks, syllabus
-- coverage, flashcards due, assignments pending) plus their own
-- grade planner target and latest what-if expected marks for
-- that subject. Own rows only, no public counts; only counts of
-- views, subjects shown and searches are recorded, never
-- subjects or numbers. Copy pinned is clipboard-only on the
-- device; only counts of copies and pinned messages in them are
-- recorded (clamped to the real pin count, participant-checked),
-- never which chat or any text. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('subject_dashboard_enabled', 'true'),
  ('private_message_copy_pinned_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('subject_dashboard_views', 0),
  ('subject_dashboard_subjects_shown', 0),
  ('subject_dashboard_searches', 0),
  ('message_copy_pinned_copies', 0),
  ('message_copy_pinned_messages', 0)
on conflict (stat_key) do nothing;

create or replace function public.my_subject_dashboard()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects jsonb;
  v_plan jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'subject_dashboard_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  with keys as (
    select lower(trim(subject)) as k, trim(subject) as name
      from public.attendance_subjects where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.academics_marks where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.syllabus_coverage where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.revision_flashcards where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.academics_assignments where user_id = v_me
  ),
  subjects as (
    select k, min(name) as name from keys
    where k <> '' group by k
  ),
  marks_ranked as (
    select lower(trim(subject)) as k,
           (scored / nullif(total, 0)) * 100 as pct,
           row_number() over (
             partition by lower(trim(subject))
             order by created_at) as rn,
           count(*) over (
             partition by lower(trim(subject))) as tests
    from public.academics_marks
    where user_id = v_me and total > 0
  ),
  latest_what_if as (
    select subjects from public.grade_what_if_scenarios
    where user_id = v_me
    order by updated_at desc limit 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', s.name,
           'attendance', (
             select case when a.id is null then null else
               jsonb_build_object(
                 'present', a.present, 'absent', a.absent,
                 'percent', case when a.present + a.absent > 0
                   then round((a.present::numeric
                     / (a.present + a.absent)) * 1000) / 10
                   else null end)
             end
             from (select 1) one
             left join public.attendance_subjects a
               on a.user_id = v_me
              and lower(trim(a.subject)) = s.k
             limit 1),
           'marks', (
             select case when count(*) = 0 then null else
               jsonb_build_object(
                 'tests', count(*),
                 'averagePercent', round(avg(pct) * 10) / 10,
                 'latestPercent', round(
                   (array_agg(pct order by rn desc))[1] * 10) / 10,
                 'slope', case when count(*) >= 2
                   then round(regr_slope(pct, rn)::numeric * 100)
                        / 100
                   else null end)
             end
             from marks_ranked m where m.k = s.k),
           'syllabus', (
             select case when c.id is null then null else
               jsonb_build_object(
                 'covered', c.covered_units,
                 'total', c.total_units,
                 'percent', case when c.total_units > 0
                   then round((c.covered_units::numeric
                     / c.total_units) * 1000) / 10
                   else null end)
             end
             from (select 1) one
             left join public.syllabus_coverage c
               on c.user_id = v_me
              and lower(trim(c.subject)) = s.k
             limit 1),
           'flashcards', (
             select jsonb_build_object(
               'total', count(*),
               'due', count(*) filter (
                 where due_at is null or due_at <= now()))
             from public.revision_flashcards f
             where f.user_id = v_me
               and lower(trim(f.subject)) = s.k),
           'assignments', (
             select jsonb_build_object(
               'pending', count(*) filter (where status <> 'done'),
               'overdue', count(*) filter (
                 where status <> 'done'
                   and due_on < (now() at time zone
                     'Asia/Kolkata')::date),
               'nextDue', min(due_on) filter (
                 where status <> 'done'
                   and due_on >= (now() at time zone
                     'Asia/Kolkata')::date))
             from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k),
           'expectedMarks', (
             select (elem ->> 'marks')::numeric
             from latest_what_if w,
                  jsonb_array_elements(
                    coalesce(w.subjects, '[]'::jsonb)) elem
             where lower(trim(coalesce(elem ->> 'subject', '')))
                   = s.k
             limit 1)
         ) order by s.name), '[]'::jsonb)
    into v_subjects
  from subjects s;
  select case when p.user_id is null then null else
           jsonb_build_object(
             'currentCgpa', p.current_cgpa,
             'creditsDone', p.credits_done,
             'targetCgpa', p.target_cgpa,
             'creditsLeft', p.credits_left,
             'neededSgpa', case when p.credits_left > 0 then
               round(((p.target_cgpa
                         * (p.credits_done + p.credits_left)
                       - p.current_cgpa * p.credits_done)
                      / p.credits_left) * 100) / 100
               else null end)
         end
    into v_plan
  from (select 1) one
  left join public.grade_planner p on p.user_id = v_me;
  perform public.bump_lifetime_stat('subject_dashboard_views');
  perform public.bump_daily_stat('subject_dashboard_views');
  perform public.bump_lifetime_stat(
    'subject_dashboard_subjects_shown',
    jsonb_array_length(v_subjects));
  return jsonb_build_object(
    'enabled', true,
    'subjects', v_subjects,
    'gradePlan', v_plan);
end;
$$;
revoke all on function public.my_subject_dashboard()
  from public, anon;
grant execute on function public.my_subject_dashboard()
  to authenticated;

-- Count-only: the searched text never leaves the device.
create or replace function public.record_subject_dashboard_search()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'subject_dashboard_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('subject_dashboard_searches');
  perform public.bump_daily_stat('subject_dashboard_searches');
end;
$$;
revoke all on function public.record_subject_dashboard_search()
  from public, anon;
grant execute on function public.record_subject_dashboard_search()
  to authenticated;

create or replace function public.admin_subject_dashboard_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'subjectDashboardViews',
      public.lifetime_stat('subject_dashboard_views'),
    'subjectDashboardViewsToday',
      public.daily_stat('subject_dashboard_views'),
    'subjectDashboardSubjectsShown',
      public.lifetime_stat('subject_dashboard_subjects_shown'),
    'subjectDashboardSearches',
      public.lifetime_stat('subject_dashboard_searches'),
    'subjectDashboardSearchesToday',
      public.daily_stat('subject_dashboard_searches'));
end;
$$;
revoke all on function public.admin_subject_dashboard_stats()
  from public, anon;
grant execute on function public.admin_subject_dashboard_stats()
  to authenticated;

-- Count-only: pinned texts never leave the device. The count is
-- clamped to the conversation's real pin count and the caller
-- must be a participant.
create or replace function public.record_message_copy_pinned(
  p_conversation_id uuid, p_count integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_real integer;
  v_count integer;
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('private_messages_enabled',
                           'private_message_pinned_enabled',
                           'private_message_copy_pinned_enabled')
               and value = 'false') then
    return;
  end if;
  if not public.can_access_conversation(p_conversation_id) then
    return;
  end if;
  select count(*) into v_real
  from public.direct_message_pins pin
  join public.direct_messages mm on mm.id = pin.message_id
  where pin.conversation_id = p_conversation_id
    and mm.deleted_at is null;
  if v_real = 0 then return; end if;
  v_count := least(greatest(coalesce(p_count, 0), 0), v_real);
  perform public.bump_lifetime_stat('message_copy_pinned_copies');
  perform public.bump_daily_stat('message_copy_pinned_copies');
  perform public.bump_lifetime_stat(
    'message_copy_pinned_messages', v_count);
end;
$$;
revoke all on function public.record_message_copy_pinned(uuid, integer)
  from public, anon;
grant execute on function public.record_message_copy_pinned(uuid, integer)
  to authenticated;

create or replace function public.admin_message_copy_pinned_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messageCopyPinnedCopies',
      public.lifetime_stat('message_copy_pinned_copies'),
    'messageCopyPinnedCopiesToday',
      public.daily_stat('message_copy_pinned_copies'),
    'messageCopyPinnedMessages',
      public.lifetime_stat('message_copy_pinned_messages'));
end;
$$;
revoke all on function public.admin_message_copy_pinned_stats()
  from public, anon;
grant execute on function public.admin_message_copy_pinned_stats()
  to authenticated;

notify pgrst, 'reload schema';
