-- Jam weekly listening goal (v515 BIG) + Academics copy
-- syllabus coverage (v515 SMALL). The goal and its progress
-- (song minutes from the caller's own jam_my_history, week
-- Mon-Sun IST) are private to each person; no reminders and
-- nothing public. Coverage copies are clipboard-only on the
-- device; only a count of real copies and subjects in them is
-- recorded, never the subjects. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('jam_listening_goal_enabled', 'true'),
  ('academics_syllabus_coverage_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_listening_goal_sets', 0),
  ('syllabus_coverage_copies', 0),
  ('syllabus_coverage_copy_subjects', 0)
on conflict (stat_key) do nothing;

create table if not exists public.jam_listening_goals (
  user_id uuid primary key
    references auth.users(id) on delete cascade,
  weekly_minutes int not null
    check (weekly_minutes between 15 and 10080),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.jam_listening_goals enable row level security;
revoke all on public.jam_listening_goals
  from public, anon, authenticated;

create or replace function public.jam_listening_goal_payload(
  p_me uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_start timestamptz := (date_trunc('week',
      (now() at time zone 'Asia/Kolkata')))
    at time zone 'Asia/Kolkata';
  v_end timestamptz := v_start + interval '7 days';
begin
  return jsonb_build_object(
    'enabled', true,
    'goalMinutes', (select weekly_minutes
      from public.jam_listening_goals where user_id = p_me),
    'weekLabel', to_char(v_start at time zone 'Asia/Kolkata',
                         'FMDD Mon'),
    'weekMinutes', (select coalesce(
        floor(sum(duration_seconds) / 60), 0)::int
      from public.jam_my_history
      where user_id = p_me
        and created_at >= v_start and created_at < v_end),
    'songs', (select count(*) from public.jam_my_history
      where user_id = p_me
        and created_at >= v_start and created_at < v_end),
    'activeDays', (select count(distinct
        (created_at at time zone 'Asia/Kolkata')::date)
      from public.jam_my_history
      where user_id = p_me
        and created_at >= v_start and created_at < v_end));
end; $$;
revoke all on function public.jam_listening_goal_payload(uuid)
  from public, anon, authenticated;

create or replace function public.my_jam_listening_goal()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_listening_goal_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  return public.jam_listening_goal_payload(v_me);
end; $$;
revoke all on function public.my_jam_listening_goal()
  from public, anon;
grant execute on function public.my_jam_listening_goal()
  to authenticated;

create or replace function public.set_jam_listening_goal(
  p_minutes int)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_minutes is null or p_minutes not between 15 and 10080 then
    raise exception 'That goal could not be saved';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_listening_goal_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    raise exception 'Weekly listening goal is currently turned off';
  end if;
  insert into public.jam_listening_goals (user_id, weekly_minutes)
  values (v_me, p_minutes)
  on conflict (user_id) do update
    set weekly_minutes = excluded.weekly_minutes,
        updated_at = now();
  perform public.bump_lifetime_stat('jam_listening_goal_sets');
  perform public.bump_daily_stat('jam_listening_goal_sets');
  return public.jam_listening_goal_payload(v_me);
end; $$;
revoke all on function public.set_jam_listening_goal(int)
  from public, anon;
grant execute on function public.set_jam_listening_goal(int)
  to authenticated;

-- Clearing stays allowed even when turned off, so a saved goal
-- can always be removed by its owner.
create or replace function public.clear_jam_listening_goal()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.jam_listening_goals where user_id = v_me;
  if exists (select 1 from public.site_settings
             where key in ('jam_listening_goal_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return jsonb_build_object('enabled', false);
  end if;
  return public.jam_listening_goal_payload(v_me);
end; $$;
revoke all on function public.clear_jam_listening_goal()
  from public, anon;
grant execute on function public.clear_jam_listening_goal()
  to authenticated;

create or replace function public.admin_jam_listening_goal_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamListeningGoalPeopleNow',
      (select count(*) from public.jam_listening_goals),
    'jamListeningGoalMinutesNow',
      (select coalesce(sum(weekly_minutes), 0)
       from public.jam_listening_goals),
    'jamListeningGoalSets',
      public.lifetime_stat('jam_listening_goal_sets'),
    'jamListeningGoalSetsToday',
      public.daily_stat('jam_listening_goal_sets'));
end; $$;
revoke all on function public.admin_jam_listening_goal_stats()
  from public, anon;
grant execute on function public.admin_jam_listening_goal_stats()
  to authenticated;

-- my_syllabus_coverage now also reports copyEnabled (v515).
create or replace function public.my_syllabus_coverage()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'academics_syllabus_coverage_enabled'
        and value = 'false'),
    'copyEnabled', not exists (select 1 from public.site_settings
      where key in ('academics_syllabus_coverage_enabled',
                    'academics_syllabus_coverage_copy_enabled')
        and value = 'false'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'subject', e.subject,
        'total_units', e.total_units,
        'covered_units', e.covered_units)
        order by e.subject)
      from public.syllabus_coverage e where e.user_id = v_me),
      '[]'::jsonb));
end; $$;
revoke all on function public.my_syllabus_coverage() from public, anon;
grant execute on function public.my_syllabus_coverage() to authenticated;

-- Count only; subjects never leave the device. Needs copy and
-- the tracker on, and a real saved subject.
create or replace function public.record_syllabus_coverage_copy(
  p_subjects int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_subjects int := greatest(0, least(coalesce(p_subjects, 0), 60));
begin
  if v_me is null or v_subjects = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('academics_syllabus_coverage_copy_enabled',
                           'academics_syllabus_coverage_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.syllabus_coverage
                 where user_id = v_me) then
    return;
  end if;
  perform public.bump_lifetime_stat('syllabus_coverage_copies');
  perform public.bump_daily_stat('syllabus_coverage_copies');
  perform public.bump_lifetime_stat(
    'syllabus_coverage_copy_subjects', v_subjects);
end;
$$;
revoke all on function public.record_syllabus_coverage_copy(int)
  from public, anon;
grant execute on function public.record_syllabus_coverage_copy(int)
  to authenticated;

create or replace function public.admin_syllabus_coverage_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'syllabusCoverageCopies',
      public.lifetime_stat('syllabus_coverage_copies'),
    'syllabusCoverageCopiesToday',
      public.daily_stat('syllabus_coverage_copies'),
    'syllabusCoverageCopySubjects',
      public.lifetime_stat('syllabus_coverage_copy_subjects'));
end; $$;
revoke all on function public.admin_syllabus_coverage_copy_stats()
  from public, anon;
grant execute on function public.admin_syllabus_coverage_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
