-- Clubs event planner (v513 BIG) + Mess copy picks summary
-- (v513 SMALL). Events are private to each person, only for
-- clubs they marked I'm interested; nobody else sees them.
-- Summary copies are clipboard-only on the device; only a count
-- of real copies and picks in them is recorded, never the
-- picks. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('clubs_event_planner_enabled', 'true'),
  ('mess_copy_nutrition_summary_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('clubs_event_adds', 0),
  ('mess_nutrition_summary_copies', 0),
  ('mess_nutrition_summary_copy_picks', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_event_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  club_slug text not null check (club_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                                 and char_length(club_slug) <= 60),
  title text not null check (char_length(trim(title)) between 1 and 80),
  event_date date not null,
  event_time time,
  place text check (place is null
                    or char_length(trim(place)) between 1 and 80),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists club_event_plans_user_date_idx
  on public.club_event_plans (user_id, event_date);
alter table public.club_event_plans enable row level security;
revoke all on public.club_event_plans
  from public, anon, authenticated;

create or replace function public.my_club_events()
returns table (id uuid, club_slug text, title text,
               event_date date, event_time time, place text,
               done boolean)
language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return query
    select e.id, e.club_slug, e.title, e.event_date, e.event_time,
           e.place, e.done
      from public.club_event_plans e
      join public.club_interests i
        on i.club_slug = e.club_slug and i.user_id = e.user_id
     where e.user_id = v_me
     order by e.event_date, e.event_time nulls last, e.title;
end; $$;
revoke all on function public.my_club_events() from public, anon;
grant execute on function public.my_club_events() to authenticated;

create or replace function public.add_club_event(
  p_club_slug text, p_title text, p_event_date date,
  p_event_time time default null, p_place text default null)
returns uuid language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_slug text := lower(trim(coalesce(p_club_slug, '')));
  v_title text := trim(coalesce(p_title, ''));
  v_place text := nullif(trim(coalesce(p_place, '')), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(v_slug) > 60
     or char_length(v_title) not between 1 and 80
     or p_event_date is null
     or (v_place is not null and char_length(v_place) > 80) then
    raise exception 'That event could not be saved';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_interest_enabled',
                           'clubs_event_planner_enabled')
               and value = 'false') then
    raise exception 'Club event planner is currently turned off';
  end if;
  if not exists (select 1 from public.club_interests
                 where user_id = v_me and club_slug = v_slug) then
    raise exception 'Mark the club I''m interested first';
  end if;
  if (select count(*) from public.club_event_plans
       where user_id = v_me) >= 100 then
    raise exception 'That event could not be saved';
  end if;
  insert into public.club_event_plans
    (user_id, club_slug, title, event_date, event_time, place)
  values (v_me, v_slug, v_title, p_event_date, p_event_time, v_place)
  returning id into v_id;
  perform public.bump_lifetime_stat('clubs_event_adds');
  perform public.bump_daily_stat('clubs_event_adds');
  return v_id;
end; $$;
revoke all on function public.add_club_event(text, text, date, time, text)
  from public, anon;
grant execute on function public.add_club_event(text, text, date, time, text)
  to authenticated;

-- Deleting / marking done stays allowed even when turned off, so
-- a saved event can always be managed by its owner.
create or replace function public.delete_club_event(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.club_event_plans
   where id = p_id and user_id = v_me;
end; $$;
revoke all on function public.delete_club_event(uuid) from public, anon;
grant execute on function public.delete_club_event(uuid) to authenticated;

create or replace function public.set_club_event_done(
  p_id uuid, p_done boolean)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  update public.club_event_plans
     set done = coalesce(p_done, false)
   where id = p_id and user_id = v_me;
end; $$;
revoke all on function public.set_club_event_done(uuid, boolean)
  from public, anon;
grant execute on function public.set_club_event_done(uuid, boolean)
  to authenticated;

create or replace function public.admin_clubs_event_planner_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'clubsEventPeople', (select count(distinct user_id)
      from public.club_event_plans),
    'clubsEventsSaved', (select count(*)
      from public.club_event_plans),
    'clubsEventsUpcoming', (select count(*)
      from public.club_event_plans
      where not done
        and event_date >= (now() at time zone 'Asia/Kolkata')::date),
    'clubsEventAdds',
      public.lifetime_stat('clubs_event_adds'),
    'clubsEventAddsToday',
      public.daily_stat('clubs_event_adds'));
end; $$;
revoke all on function public.admin_clubs_event_planner_stats()
  from public, anon;
grant execute on function public.admin_clubs_event_planner_stats()
  to authenticated;

-- Count only; picks never leave the device. Needs copy, the
-- summary, the meal planner and favourite dishes on.
create or replace function public.record_mess_copy_nutrition_summary(
  p_picks int default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_picks int := greatest(0, least(coalesce(p_picks, 0), 60));
begin
  if v_me is null or v_picks = 0 then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('mess_copy_nutrition_summary_enabled',
                           'mess_nutrition_summary_enabled',
                           'mess_meal_planner_enabled',
                           'mess_favourites_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('mess_nutrition_summary_copies');
  perform public.bump_daily_stat('mess_nutrition_summary_copies');
  perform public.bump_lifetime_stat(
    'mess_nutrition_summary_copy_picks', v_picks);
end;
$$;
revoke all on function public.record_mess_copy_nutrition_summary(int)
  from public, anon;
grant execute on function public.record_mess_copy_nutrition_summary(int)
  to authenticated;

create or replace function public.admin_mess_copy_nutrition_summary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'messNutritionSummaryCopies',
      public.lifetime_stat('mess_nutrition_summary_copies'),
    'messNutritionSummaryCopiesToday',
      public.daily_stat('mess_nutrition_summary_copies'),
    'messNutritionSummaryCopyPicks',
      public.lifetime_stat('mess_nutrition_summary_copy_picks'));
end; $$;
revoke all on function public.admin_mess_copy_nutrition_summary_stats()
  from public, anon;
grant execute on function public.admin_mess_copy_nutrition_summary_stats()
  to authenticated;

notify pgrst, 'reload schema';
