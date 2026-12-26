-- Clubs personal club planner (v492 BIG) + Mess copy meal plan
-- (v492 SMALL). The planner is private to each person: their own
-- interested clubs, the announcements they can already see, and a
-- private plan status per club; nobody else sees it. Meal plan
-- copies are clipboard-only on the device; only a count is
-- recorded, never the picks. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('clubs_planner_enabled', 'true'),
  ('mess_copy_meal_plan_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('clubs_planner_sets', 0),
  ('mess_meal_plan_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_planner_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  club_slug text not null check (club_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                                 and char_length(club_slug) <= 60),
  status text not null check (status in ('join', 'attending', 'watch')),
  updated_at timestamptz not null default now(),
  primary key (user_id, club_slug)
);
alter table public.club_planner_entries enable row level security;
revoke all on public.club_planner_entries
  from public, anon, authenticated;

create or replace function public.my_club_planner()
returns table (club_slug text, status text)
language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return query
    select e.club_slug, e.status
      from public.club_planner_entries e
      join public.club_interests i
        on i.club_slug = e.club_slug and i.user_id = e.user_id
     where e.user_id = v_me
     order by e.club_slug;
end; $$;
revoke all on function public.my_club_planner() from public, anon;
grant execute on function public.my_club_planner() to authenticated;

create or replace function public.set_club_planner_status(
  p_club_slug text, p_status text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_slug text := lower(trim(coalesce(p_club_slug, '')));
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) > 60 then
    raise exception 'That plan could not be saved';
  end if;
  if p_status is null then
    -- Clearing stays allowed even when turned off, so a saved
    -- plan can always be cleared by its owner.
    delete from public.club_planner_entries
     where user_id = v_me and club_slug = v_slug;
    return;
  end if;
  if p_status not in ('join', 'attending', 'watch') then
    raise exception 'That plan could not be saved';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_interest_enabled',
                           'clubs_planner_enabled')
               and value = 'false') then
    raise exception 'Club planner is currently turned off';
  end if;
  if not exists (select 1 from public.club_interests
                 where user_id = v_me and club_slug = v_slug) then
    raise exception 'Mark the club I''m interested first';
  end if;
  insert into public.club_planner_entries (user_id, club_slug, status)
  values (v_me, v_slug, p_status)
  on conflict (user_id, club_slug)
  do update set status = excluded.status, updated_at = now();
  perform public.bump_lifetime_stat('clubs_planner_sets');
  perform public.bump_daily_stat('clubs_planner_sets');
end; $$;
revoke all on function public.set_club_planner_status(text, text)
  from public, anon;
grant execute on function public.set_club_planner_status(text, text)
  to authenticated;

create or replace function public.admin_clubs_planner_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'clubsPlannerPeople', (select count(distinct user_id)
      from public.club_planner_entries),
    'clubsPlannerEntries', (select count(*)
      from public.club_planner_entries),
    'clubsPlannerSets',
      public.lifetime_stat('clubs_planner_sets'),
    'clubsPlannerSetsToday',
      public.daily_stat('clubs_planner_sets'));
end; $$;
revoke all on function public.admin_clubs_planner_stats()
  from public, anon;
grant execute on function public.admin_clubs_planner_stats()
  to authenticated;

create or replace function public.record_mess_copy_meal_plan()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('mess_favourites_enabled',
                           'mess_meal_planner_enabled',
                           'mess_copy_meal_plan_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('mess_meal_plan_copies');
  perform public.bump_daily_stat('mess_meal_plan_copies');
end; $$;
revoke all on function public.record_mess_copy_meal_plan()
  from public, anon;
grant execute on function public.record_mess_copy_meal_plan()
  to authenticated;

create or replace function public.admin_mess_copy_meal_plan_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'messMealPlanCopies',
      public.lifetime_stat('mess_meal_plan_copies'),
    'messMealPlanCopiesToday',
      public.daily_stat('mess_meal_plan_copies'));
end; $$;
revoke all on function public.admin_mess_copy_meal_plan_stats()
  from public, anon;
grant execute on function public.admin_mess_copy_meal_plan_stats()
  to authenticated;

notify pgrst, 'reload schema';
