-- Mess personal meal planner (v491 BIG) + Bus copy arrival board
-- (v491 SMALL). Planner picks are private to each person: when
-- their own favourite dishes are on across the week, they pick the
-- meals they plan to go for; nobody else sees the picks. Board
-- copies are clipboard-only on the device; only a count is
-- recorded, never stops or times. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('mess_meal_planner_enabled', 'true'),
  ('bus_copy_arrival_board_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('mess_meal_planner_adds', 0),
  ('bus_arrival_board_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_meal_plan_picks (
  user_id uuid not null references auth.users(id) on delete cascade,
  day_index smallint not null check (day_index between 0 and 6),
  meal text not null check (char_length(meal) between 1 and 40),
  dish text not null check (char_length(dish) between 2 and 60),
  pick_key text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, pick_key)
);
alter table public.mess_meal_plan_picks enable row level security;
revoke all on public.mess_meal_plan_picks
  from public, anon, authenticated;

create or replace function public.my_mess_meal_plan()
returns table (day_index smallint, meal text, dish text)
language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return query
    select p.day_index, p.meal, p.dish
      from public.mess_meal_plan_picks p
     where p.user_id = v_me
     order by p.day_index, lower(p.meal), lower(p.dish);
end; $$;
revoke all on function public.my_mess_meal_plan() from public, anon;
grant execute on function public.my_mess_meal_plan() to authenticated;

create or replace function public.set_mess_meal_plan_pick(
  p_day integer, p_meal text, p_dish text, p_picked boolean)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_meal text := regexp_replace(trim(coalesce(p_meal, '')), '\s+', ' ', 'g');
  v_dish text := regexp_replace(trim(coalesce(p_dish, '')), '\s+', ' ', 'g');
  v_key text := p_day || '|' || lower(v_meal) || '|' || lower(v_dish);
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if p_day is null or p_day < 0 or p_day > 6
     or char_length(v_meal) < 1 or char_length(v_meal) > 40
     or char_length(v_dish) < 2 or char_length(v_dish) > 60 then
    raise exception 'That pick could not be saved';
  end if;
  if not coalesce(p_picked, false) then
    -- Unpicking stays allowed even when turned off, so a saved
    -- plan can always be cleared by its owner.
    delete from public.mess_meal_plan_picks
     where user_id = v_me and pick_key = v_key;
    return;
  end if;
  if exists (select 1 from public.site_settings
             where key in ('mess_favourites_enabled',
                           'mess_meal_planner_enabled')
               and value = 'false') then
    raise exception 'Meal planner is currently turned off';
  end if;
  if exists (select 1 from public.mess_meal_plan_picks
             where user_id = v_me and pick_key = v_key) then
    return;
  end if;
  if (select count(*) from public.mess_meal_plan_picks
      where user_id = v_me) >= 60 then
    raise exception 'Your plan is full — unpick something first';
  end if;
  insert into public.mess_meal_plan_picks
    (user_id, day_index, meal, dish, pick_key)
  values (v_me, p_day, v_meal, v_dish, v_key);
  perform public.bump_lifetime_stat('mess_meal_planner_adds');
  perform public.bump_daily_stat('mess_meal_planner_adds');
end; $$;
revoke all on function public.set_mess_meal_plan_pick(
  integer, text, text, boolean) from public, anon;
grant execute on function public.set_mess_meal_plan_pick(
  integer, text, text, boolean) to authenticated;

create or replace function public.clear_mess_meal_plan()
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.mess_meal_plan_picks where user_id = v_me;
end; $$;
revoke all on function public.clear_mess_meal_plan() from public, anon;
grant execute on function public.clear_mess_meal_plan() to authenticated;

create or replace function public.admin_mess_meal_planner_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'messMealPlannerPeople', (select count(distinct user_id)
      from public.mess_meal_plan_picks),
    'messMealPlannerPicks', (select count(*)
      from public.mess_meal_plan_picks),
    'messMealPlannerAdds',
      public.lifetime_stat('mess_meal_planner_adds'),
    'messMealPlannerAddsToday',
      public.daily_stat('mess_meal_planner_adds'));
end; $$;
revoke all on function public.admin_mess_meal_planner_stats()
  from public, anon;
grant execute on function public.admin_mess_meal_planner_stats()
  to authenticated;

create or replace function public.record_bus_copy_arrival_board()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('bus_stop_favourites_enabled',
                           'bus_arrival_board_enabled',
                           'bus_copy_arrival_board_enabled')
               and value = 'false') then
    return; end if;
  perform public.bump_lifetime_stat('bus_arrival_board_copies');
  perform public.bump_daily_stat('bus_arrival_board_copies');
end; $$;
revoke all on function public.record_bus_copy_arrival_board()
  from public, anon;
grant execute on function public.record_bus_copy_arrival_board()
  to authenticated;

create or replace function public.admin_bus_copy_arrival_board_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'busArrivalBoardCopies',
      public.lifetime_stat('bus_arrival_board_copies'),
    'busArrivalBoardCopiesToday',
      public.daily_stat('bus_arrival_board_copies'));
end; $$;
revoke all on function public.admin_bus_copy_arrival_board_stats()
  from public, anon;
grant execute on function public.admin_bus_copy_arrival_board_stats()
  to authenticated;

notify pgrst, 'reload schema';
