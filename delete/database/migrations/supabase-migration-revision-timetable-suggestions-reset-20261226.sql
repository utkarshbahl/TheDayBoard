-- Academics revision timetable planner (v571 BIG) + Home
-- feature suggestions reset dismissed (v571 SMALL). The
-- timetable is one saved day-by-day revision plan per
-- person, built on their device from their own existing
-- Academics data only (exam planner dates, syllabus
-- coverage, flashcards due, open assignments, marks
-- average per subject) and stored as their own row
-- (RLS own-select, writes RPC-only). Sessions can be
-- marked done or missed and the remaining days
-- regenerated without losing completed sessions. No
-- reminders, no ratings, no public counts; Admin sees
-- counts only, never subjects, dates or focus text.
-- Reset dismissed clears only the caller's own
-- suggestion dismissals so those features can be
-- suggested again; only counts of resets and cleared
-- dismissals are recorded. Lifetime counters only grow.
-- Labels mirror ACADEMICS.revisionTimetable and
-- HOME.featureSuggestions.reset in config.js.

insert into public.site_settings (key, value) values
  ('revision_timetable_enabled', 'true'),
  ('home_feature_suggestions_reset_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('revision_timetable_views', 0),
  ('revision_timetable_saves', 0),
  ('revision_timetable_regenerations', 0),
  ('revision_timetable_sessions_done', 0),
  ('revision_timetable_sessions_missed', 0),
  ('revision_timetable_deletes', 0),
  ('home_feature_suggestions_resets', 0),
  ('home_feature_suggestions_reset_cleared', 0)
on conflict (stat_key) do nothing;

create table if not exists public.revision_timetable_plans (
  user_id uuid primary key references auth.users (id)
    on delete cascade,
  exam_label text not null default ''
    check (char_length(exam_label) <= 80),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  daily_minutes integer not null
    check (daily_minutes between 15 and 720),
  subjects jsonb not null default '[]'::jsonb
    check (jsonb_typeof(subjects) = 'array'),
  sessions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(sessions) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.revision_timetable_plans
  enable row level security;
revoke all on public.revision_timetable_plans
  from public, anon, authenticated;
grant select on public.revision_timetable_plans
  to authenticated;
drop policy if exists "Own revision timetable only"
  on public.revision_timetable_plans;
create policy "Own revision timetable only"
  on public.revision_timetable_plans
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function
  public.revision_timetable_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'revision_timetable_enabled'
      and value = 'false');
$$;
revoke all on function public.revision_timetable_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_feature_suggestions_reset_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_feature_suggestions_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_feature_suggestions_reset_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_feature_suggestions_reset_enabled()
  from public, anon, authenticated;

-- Own plan plus own per-subject signals only.
create or replace function public.my_revision_timetable(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects jsonb;
  v_plan jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_timetable_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'revision_timetable_views');
    perform public.bump_daily_stat(
      'revision_timetable_views');
  end if;
  with keys as (
    select lower(trim(subject)) as k, trim(subject) as name
      from public.exam_planner_subjects where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.syllabus_coverage where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.revision_flashcards where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.academics_assignments where user_id = v_me
    union all
    select lower(trim(subject)), trim(subject)
      from public.academics_marks where user_id = v_me
  ),
  subjects as (
    select k, min(name) as name from keys
    where k <> '' group by k
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', s.name,
           'examDate', (
             select min(e.exam_date)
             from public.exam_planner_subjects e
             where e.user_id = v_me
               and lower(trim(e.subject)) = s.k
               and e.exam_date >= (now() at time zone
                 'Asia/Kolkata')::date),
           'syllabusPercent', (
             select case when c.total_units > 0
               then round((c.covered_units::numeric
                 / c.total_units) * 1000) / 10 else null end
             from public.syllabus_coverage c
             where c.user_id = v_me
               and lower(trim(c.subject)) = s.k limit 1),
           'syllabusCovered', (
             select c.covered_units
             from public.syllabus_coverage c
             where c.user_id = v_me
               and lower(trim(c.subject)) = s.k limit 1),
           'syllabusTotal', (
             select c.total_units
             from public.syllabus_coverage c
             where c.user_id = v_me
               and lower(trim(c.subject)) = s.k limit 1),
           'flashcardsDue', (
             select count(*) from public.revision_flashcards f
             where f.user_id = v_me
               and lower(trim(f.subject)) = s.k
               and (f.due_at is null or f.due_at <= now())),
           'flashcardsTotal', (
             select count(*) from public.revision_flashcards f
             where f.user_id = v_me
               and lower(trim(f.subject)) = s.k),
           'assignmentsPending', (
             select count(*) from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k
               and a.status <> 'done'),
           'assignmentsOverdue', (
             select count(*) from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k
               and a.status <> 'done'
               and a.due_on < (now() at time zone
                 'Asia/Kolkata')::date),
           'nextAssignmentDue', (
             select min(a.due_on)
             from public.academics_assignments a
             where a.user_id = v_me
               and lower(trim(a.subject)) = s.k
               and a.status <> 'done'
               and a.due_on >= (now() at time zone
                 'Asia/Kolkata')::date),
           'marksAverage', (
             select case when count(*) = 0 then null
               else round(avg((scored / nullif(total, 0))
                 * 100) * 10) / 10 end
             from public.academics_marks m
             where m.user_id = v_me
               and lower(trim(m.subject)) = s.k
               and m.total > 0),
           'marksTests', (
             select count(*) from public.academics_marks m
             where m.user_id = v_me
               and lower(trim(m.subject)) = s.k
               and m.total > 0)
         ) order by s.name), '[]'::jsonb)
    into v_subjects
  from subjects s;
  select case when p.user_id is null then null else
           jsonb_build_object(
             'examLabel', p.exam_label,
             'startDate', p.start_date,
             'endDate', p.end_date,
             'dailyMinutes', p.daily_minutes,
             'subjects', p.subjects,
             'sessions', p.sessions,
             'updatedAt', p.updated_at)
         end
    into v_plan
  from (select 1) one
  left join public.revision_timetable_plans p
    on p.user_id = v_me;
  return jsonb_build_object(
    'enabled', true,
    'subjects', v_subjects,
    'plan', v_plan);
end;
$$;
revoke all on function public.my_revision_timetable(boolean)
  from public, anon;
grant execute on function public.my_revision_timetable(boolean)
  to authenticated;

-- Save (or regenerate) your own plan. Bounds mirror
-- ACADEMICS.revisionTimetable in config.js: at most 92
-- days, 15-720 daily minutes, at most 20 subjects and
-- 600 sessions, each session inside the range for a
-- chosen subject. Completed sessions sent back by the
-- device are kept as sent.
create or replace function public.save_revision_timetable(
  p_exam_label text, p_start_date date, p_end_date date,
  p_daily_minutes integer, p_subjects jsonb,
  p_sessions jsonb, p_regenerated boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_session jsonb;
  v_subject text;
begin
  if v_me is null or not public.revision_timetable_enabled()
      or p_start_date is null or p_end_date is null
      or p_end_date < p_start_date
      or p_end_date - p_start_date > 91
      or p_start_date < v_today - 92
      or p_end_date > v_today + 366
      or p_daily_minutes is null
      or p_daily_minutes < 15 or p_daily_minutes > 720
      or jsonb_typeof(coalesce(p_subjects, 'null'::jsonb))
           <> 'array'
      or jsonb_typeof(coalesce(p_sessions, 'null'::jsonb))
           <> 'array'
      or jsonb_array_length(p_subjects) < 1
      or jsonb_array_length(p_subjects) > 20
      or jsonb_array_length(p_sessions) < 1
      or jsonb_array_length(p_sessions) > 600
      or char_length(coalesce(p_exam_label, '')) > 80 then
    return jsonb_build_object('ok', false);
  end if;
  for v_subject in
    select jsonb_array_elements_text(p_subjects) loop
    if char_length(trim(v_subject)) < 1
        or char_length(trim(v_subject)) > 80 then
      return jsonb_build_object('ok', false);
    end if;
  end loop;
  for v_session in
    select jsonb_array_elements(p_sessions) loop
    if coalesce(v_session ->> 'id', '') !~ '^[A-Za-z0-9-]{1,40}$'
        or coalesce(v_session ->> 'status', '')
             not in ('planned', 'done', 'missed')
        or (v_session ->> 'date')::date < p_start_date
        or (v_session ->> 'date')::date > p_end_date
        or coalesce((v_session ->> 'minutes')::integer, 0)
             < 5
        or coalesce((v_session ->> 'minutes')::integer, 0)
             > p_daily_minutes
        or char_length(coalesce(v_session ->> 'focus', ''))
             > 80
        or not exists (
          select 1 from jsonb_array_elements_text(p_subjects) s
          where lower(trim(s)) = lower(trim(
            coalesce(v_session ->> 'subject', '')))) then
      return jsonb_build_object('ok', false);
    end if;
  end loop;
  insert into public.revision_timetable_plans (
    user_id, exam_label, start_date, end_date,
    daily_minutes, subjects, sessions, updated_at)
  values (v_me, trim(coalesce(p_exam_label, '')),
    p_start_date, p_end_date, p_daily_minutes,
    p_subjects, p_sessions, now())
  on conflict (user_id) do update set
    exam_label = excluded.exam_label,
    start_date = excluded.start_date,
    end_date = excluded.end_date,
    daily_minutes = excluded.daily_minutes,
    subjects = excluded.subjects,
    sessions = excluded.sessions,
    updated_at = now();
  perform public.bump_lifetime_stat(
    'revision_timetable_saves');
  perform public.bump_daily_stat('revision_timetable_saves');
  if coalesce(p_regenerated, false) then
    perform public.bump_lifetime_stat(
      'revision_timetable_regenerations');
    perform public.bump_daily_stat(
      'revision_timetable_regenerations');
  end if;
  return jsonb_build_object('ok', true,
    'sessions', jsonb_array_length(p_sessions));
end;
$$;
revoke all on function public.save_revision_timetable(
  text, date, date, integer, jsonb, jsonb, boolean)
  from public, anon;
grant execute on function public.save_revision_timetable(
  text, date, date, integer, jsonb, jsonb, boolean)
  to authenticated;

-- Mark one of your own sessions done, missed or planned.
create or replace function
  public.set_revision_timetable_session(
    p_session_id text, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_sessions jsonb;
  v_found boolean := false;
begin
  if v_me is null or not public.revision_timetable_enabled()
      or coalesce(p_status, '')
           not in ('planned', 'done', 'missed') then
    return jsonb_build_object('ok', false);
  end if;
  select sessions into v_sessions
  from public.revision_timetable_plans
  where user_id = v_me for update;
  if v_sessions is null then
    return jsonb_build_object('ok', false);
  end if;
  select coalesce(jsonb_agg(
           case when elem ->> 'id' = p_session_id
             then jsonb_set(elem, '{status}',
               to_jsonb(p_status))
             else elem end
           order by ord), '[]'::jsonb),
         bool_or(elem ->> 'id' = p_session_id)
    into v_sessions, v_found
  from jsonb_array_elements(v_sessions)
    with ordinality as t(elem, ord);
  if not coalesce(v_found, false) then
    return jsonb_build_object('ok', false);
  end if;
  update public.revision_timetable_plans
  set sessions = v_sessions, updated_at = now()
  where user_id = v_me;
  if p_status = 'done' then
    perform public.bump_lifetime_stat(
      'revision_timetable_sessions_done');
    perform public.bump_daily_stat(
      'revision_timetable_sessions_done');
  elsif p_status = 'missed' then
    perform public.bump_lifetime_stat(
      'revision_timetable_sessions_missed');
    perform public.bump_daily_stat(
      'revision_timetable_sessions_missed');
  end if;
  return jsonb_build_object('ok', true,
    'sessions', v_sessions);
end;
$$;
revoke all on function
  public.set_revision_timetable_session(text, text)
  from public, anon;
grant execute on function
  public.set_revision_timetable_session(text, text)
  to authenticated;

-- Deleting your own plan always works, even when off.
create or replace function
  public.delete_revision_timetable()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_deleted integer;
begin
  if (select auth.uid()) is null then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.revision_timetable_plans
  where user_id = (select auth.uid());
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat(
      'revision_timetable_deletes');
    perform public.bump_daily_stat(
      'revision_timetable_deletes');
  end if;
  return jsonb_build_object('ok', true,
    'deleted', v_deleted);
end;
$$;
revoke all on function public.delete_revision_timetable()
  from public, anon;
grant execute on function public.delete_revision_timetable()
  to authenticated;

create or replace function
  public.admin_revision_timetable_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'timetableViews', public.lifetime_stat(
      'revision_timetable_views'),
    'timetableViewsToday', public.daily_stat(
      'revision_timetable_views'),
    'timetablePeopleNow', (select count(*)
      from public.revision_timetable_plans),
    'timetableSessionsNow', (select coalesce(sum(
      jsonb_array_length(sessions)), 0)
      from public.revision_timetable_plans),
    'timetableDoneNow', (select count(*)
      from public.revision_timetable_plans p,
        jsonb_array_elements(p.sessions) s
      where s ->> 'status' = 'done'),
    'timetableMissedNow', (select count(*)
      from public.revision_timetable_plans p,
        jsonb_array_elements(p.sessions) s
      where s ->> 'status' = 'missed'),
    'timetableSaves', public.lifetime_stat(
      'revision_timetable_saves'),
    'timetableSavesToday', public.daily_stat(
      'revision_timetable_saves'),
    'timetableRegenerations', public.lifetime_stat(
      'revision_timetable_regenerations'),
    'timetableSessionsDone', public.lifetime_stat(
      'revision_timetable_sessions_done'),
    'timetableSessionsMissed', public.lifetime_stat(
      'revision_timetable_sessions_missed'),
    'timetableDeletes', public.lifetime_stat(
      'revision_timetable_deletes'));
end;
$$;
revoke all on function public.admin_revision_timetable_stats()
  from public, anon;
grant execute on function
  public.admin_revision_timetable_stats() to authenticated;

-- Suggestions read also says whether reset is on.
create or replace function public.my_feature_suggestions(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plans jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_feature_suggestions_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'home_feature_suggestions_views');
    perform public.bump_daily_stat(
      'home_feature_suggestions_views');
  end if;
  v_plans := public.my_home_group_plans(false);
  return jsonb_build_object(
    'enabled', true,
    'resetEnabled',
      public.home_feature_suggestions_reset_enabled(),
    'pinned', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', s.section_id, 'feature', s.feature_name)
        order by s.pinned_at, s.feature_name)
      from public.user_feature_shortcuts s
      where s.user_id = v_me and s.is_pinned), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', r.section_id, 'feature', r.feature_name,
        'opens', r.open_count)
        order by r.last_opened_at desc)
      from (
        select * from public.user_feature_shortcuts s
        where s.user_id = v_me
          and s.last_opened_at is not null
        order by s.last_opened_at desc
        limit 24) r), '[]'::jsonb),
    'dismissed', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', d.section_id, 'feature', d.feature_name))
      from public.user_feature_suggestion_dismissals d
      where d.user_id = v_me), '[]'::jsonb),
    'planKinds', coalesce((
      select jsonb_agg(distinct p ->> 'kind')
      from jsonb_array_elements(
        coalesce(v_plans -> 'plans', '[]'::jsonb)) p
      where p ->> 'kind' is not null), '[]'::jsonb));
end;
$$;
revoke all on function public.my_feature_suggestions(boolean)
  from public, anon;
grant execute on function public.my_feature_suggestions(boolean)
  to authenticated;

-- Clear only your own dismissals so dismissed features
-- can be suggested again.
create or replace function
  public.reset_feature_suggestion_dismissals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_cleared integer;
begin
  if v_me is null
      or not public.home_feature_suggestions_reset_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.user_feature_suggestion_dismissals
  where user_id = v_me;
  get diagnostics v_cleared = row_count;
  if v_cleared > 0 then
    perform public.bump_lifetime_stat(
      'home_feature_suggestions_resets');
    perform public.bump_daily_stat(
      'home_feature_suggestions_resets');
    perform public.bump_lifetime_stat(
      'home_feature_suggestions_reset_cleared', v_cleared);
    perform public.bump_daily_stat(
      'home_feature_suggestions_reset_cleared',
      now(), v_cleared);
  end if;
  return jsonb_build_object('ok', true,
    'cleared', v_cleared);
end;
$$;
revoke all on function
  public.reset_feature_suggestion_dismissals()
  from public, anon;
grant execute on function
  public.reset_feature_suggestion_dismissals()
  to authenticated;

create or replace function
  public.admin_feature_suggestions_reset_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'suggestionsResets', public.lifetime_stat(
      'home_feature_suggestions_resets'),
    'suggestionsResetsToday', public.daily_stat(
      'home_feature_suggestions_resets'),
    'suggestionsResetCleared', public.lifetime_stat(
      'home_feature_suggestions_reset_cleared'));
end;
$$;
revoke all on function
  public.admin_feature_suggestions_reset_stats()
  from public, anon;
grant execute on function
  public.admin_feature_suggestions_reset_stats()
  to authenticated;
