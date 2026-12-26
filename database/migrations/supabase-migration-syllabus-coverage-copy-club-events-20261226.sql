-- Academics syllabus coverage tracker (v514 BIG) + Clubs copy
-- event planner (v514 SMALL). Coverage rows are private to
-- each person; nobody else sees them. Event copies are
-- clipboard-only on the device; only a count of real copies
-- and events in them is recorded, never the events. Lifetime
-- counters only ever grow.

insert into public.site_settings (key, value) values
  ('academics_syllabus_coverage_enabled', 'true'),
  ('clubs_copy_event_planner_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('syllabus_coverage_saves', 0),
  ('clubs_event_planner_copies', 0),
  ('clubs_event_planner_copy_events', 0)
on conflict (stat_key) do nothing;

create table if not exists public.syllabus_coverage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(trim(subject)) between 1 and 80),
  total_units int not null check (total_units between 1 and 500),
  covered_units int not null default 0
    check (covered_units between 0 and 500
           and covered_units <= total_units),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists syllabus_coverage_user_subject_idx
  on public.syllabus_coverage (user_id, lower(subject));
alter table public.syllabus_coverage enable row level security;
revoke all on public.syllabus_coverage
  from public, anon, authenticated;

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

create or replace function public.save_syllabus_coverage(
  p_subject text, p_total_units int, p_covered_units int)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_subject text := trim(coalesce(p_subject, ''));
  v_entry public.syllabus_coverage%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if char_length(v_subject) not between 1 and 80
     or p_total_units is null or p_total_units not between 1 and 500
     or p_covered_units is null
     or p_covered_units not between 0 and p_total_units then
    raise exception 'That coverage could not be saved';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'academics_syllabus_coverage_enabled'
               and value = 'false') then
    raise exception 'Syllabus coverage is currently turned off';
  end if;
  if not exists (select 1 from public.syllabus_coverage
                 where user_id = v_me
                   and lower(subject) = lower(v_subject))
     and (select count(*) from public.syllabus_coverage
          where user_id = v_me) >= 60 then
    raise exception 'That coverage could not be saved';
  end if;
  insert into public.syllabus_coverage
    (user_id, subject, total_units, covered_units)
  values (v_me, v_subject, p_total_units, p_covered_units)
  on conflict (user_id, lower(subject)) do update
    set subject = excluded.subject,
        total_units = excluded.total_units,
        covered_units = excluded.covered_units,
        updated_at = now()
  returning * into v_entry;
  perform public.bump_lifetime_stat('syllabus_coverage_saves');
  perform public.bump_daily_stat('syllabus_coverage_saves');
  return jsonb_build_object('entry', jsonb_build_object(
    'id', v_entry.id, 'subject', v_entry.subject,
    'total_units', v_entry.total_units,
    'covered_units', v_entry.covered_units));
end; $$;
revoke all on function public.save_syllabus_coverage(text, int, int)
  from public, anon;
grant execute on function public.save_syllabus_coverage(text, int, int)
  to authenticated;

-- Deleting stays allowed even when turned off, so a saved
-- subject can always be removed by its owner.
create or replace function public.delete_syllabus_coverage(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.syllabus_coverage
   where id = p_id and user_id = v_me;
end; $$;
revoke all on function public.delete_syllabus_coverage(uuid)
  from public, anon;
grant execute on function public.delete_syllabus_coverage(uuid)
  to authenticated;

create or replace function public.admin_syllabus_coverage_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'syllabusCoveragePeopleNow', (select count(distinct user_id)
      from public.syllabus_coverage),
    'syllabusCoverageSubjectsNow', (select count(*)
      from public.syllabus_coverage),
    'syllabusCoverageUnitsNow', (select coalesce(sum(total_units), 0)
      from public.syllabus_coverage),
    'syllabusCoverageCoveredNow',
      (select coalesce(sum(covered_units), 0)
       from public.syllabus_coverage),
    'syllabusCoverageSaves',
      public.lifetime_stat('syllabus_coverage_saves'),
    'syllabusCoverageSavesToday',
      public.daily_stat('syllabus_coverage_saves'));
end; $$;
revoke all on function public.admin_syllabus_coverage_stats()
  from public, anon;
grant execute on function public.admin_syllabus_coverage_stats()
  to authenticated;

-- Count only; events never leave the device. Needs copy, the
-- event planner and interest on, and a real saved event.
create or replace function public.record_clubs_copy_event_planner(
  p_events int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_events int := greatest(0, least(coalesce(p_events, 0), 100));
begin
  if v_me is null or v_events = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_copy_event_planner_enabled',
                           'clubs_event_planner_enabled',
                           'clubs_interest_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.club_event_plans
                 where user_id = v_me) then
    return;
  end if;
  perform public.bump_lifetime_stat('clubs_event_planner_copies');
  perform public.bump_daily_stat('clubs_event_planner_copies');
  perform public.bump_lifetime_stat(
    'clubs_event_planner_copy_events', v_events);
end;
$$;
revoke all on function public.record_clubs_copy_event_planner(int)
  from public, anon;
grant execute on function public.record_clubs_copy_event_planner(int)
  to authenticated;

create or replace function public.admin_clubs_copy_event_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'clubsEventPlannerCopies',
      public.lifetime_stat('clubs_event_planner_copies'),
    'clubsEventPlannerCopiesToday',
      public.daily_stat('clubs_event_planner_copies'),
    'clubsEventPlannerCopyEvents',
      public.lifetime_stat('clubs_event_planner_copy_events'));
end; $$;
revoke all on function public.admin_clubs_copy_event_planner_stats()
  from public, anon;
grant execute on function public.admin_clubs_copy_event_planner_stats()
  to authenticated;

notify pgrst, 'reload schema';
