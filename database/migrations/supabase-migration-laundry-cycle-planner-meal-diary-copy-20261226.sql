-- Laundry personal cycle planner (v532 BIG) + Mess copy meal
-- diary (v532 SMALL). The cycle planner is own-only and
-- private: log your own wash cycles (date, load type), see
-- your usual day/time pattern and next suggested slot worked
-- out on your device from your own cycles and past tokens
-- plus the current queue, and a monthly summary. No alerts
-- or reminders; nobody else sees it and Admin sees counts
-- only, never dates or load types. Copy meal diary is
-- clipboard-only on the device; only counts of copies and
-- meals in them are recorded (clamped to the caller's real
-- diary), never dishes or meals. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('laundry_cycle_planner_enabled', 'true'),
  ('mess_meal_diary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('laundry_cycle_logged', 0),
  ('laundry_cycle_edits', 0),
  ('laundry_cycle_deletes', 0),
  ('laundry_cycle_views', 0),
  ('mess_meal_diary_copies', 0),
  ('mess_meal_diary_copy_meals', 0)
on conflict (stat_key) do nothing;

create table if not exists public.laundry_wash_cycles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cycle_date date not null,
  load_type text not null check (char_length(load_type) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists laundry_wash_cycles_user_idx
  on public.laundry_wash_cycles (user_id, cycle_date desc);
alter table public.laundry_wash_cycles enable row level security;
revoke all on public.laundry_wash_cycles
  from public, anon, authenticated;

-- Own cycles, newest first, with own monthly summary. The
-- usual pattern and next suggested slot are worked out on the
-- device from these cycles, own past tokens and the live
-- queue. Off returns enabled=false and no entries.
-- p_count_view counts one view per visit (client-flagged).
create or replace function public.my_laundry_cycle_planner(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_month date := date_trunc('month',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_cycle_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('laundry_cycle_views');
    perform public.bump_daily_stat('laundry_cycle_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*) from public.laundry_wash_cycles
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.cycle_date,
               'loadType', e.load_type)
             order by e.cycle_date desc, e.created_at desc)
      from (select * from public.laundry_wash_cycles
            where user_id = v_me
            order by cycle_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'monthCycles', (select count(*)
                      from public.laundry_wash_cycles
                      where user_id = v_me
                        and cycle_date >= v_month
                        and cycle_date < v_month + interval '1 month'),
      'total', (select count(*) from public.laundry_wash_cycles
                where user_id = v_me),
      'lastDate', (select max(cycle_date)
                   from public.laundry_wash_cycles
                   where user_id = v_me),
      'mostLoad', (select load_type
                   from public.laundry_wash_cycles
                   where user_id = v_me
                   group by load_type
                   order by count(*) desc, max(cycle_date) desc,
                            load_type
                   limit 1),
      'mostLoadCount', coalesce((
        select count(*) from public.laundry_wash_cycles
        where user_id = v_me
        group by load_type order by count(*) desc limit 1), 0)));
end;
$$;
revoke all on function
  public.my_laundry_cycle_planner(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_laundry_cycle_planner(integer, integer, boolean)
  to authenticated;

-- Log a new own wash cycle, or edit an own entry when p_id
-- is given. Off blocks saving.
create or replace function public.save_laundry_wash_cycle(
  p_id uuid default null, p_date date default null,
  p_load_type text default '')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_load text := regexp_replace(trim(coalesce(p_load_type, '')),
                                '\s+', ' ', 'g');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_cycle_planner_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_load) not between 1 and 40
     or p_date is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 1
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.laundry_wash_cycles
    set cycle_date = p_date, load_type = v_load,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('laundry_cycle_edits');
    perform public.bump_daily_stat('laundry_cycle_edits');
    return jsonb_build_object('ok', true, 'id', v_id, 'edited', true);
  end if;
  insert into public.laundry_wash_cycles
    (user_id, cycle_date, load_type)
  values (v_me, p_date, v_load)
  returning id into v_id;
  perform public.bump_lifetime_stat('laundry_cycle_logged');
  perform public.bump_daily_stat('laundry_cycle_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_laundry_wash_cycle(
  uuid, date, text) from public, anon;
grant execute on function public.save_laundry_wash_cycle(
  uuid, date, text) to authenticated;

-- Delete an own cycle. Always works, even when off, so the
-- planner can always be tidied; only a real delete is counted.
create or replace function public.delete_laundry_wash_cycle(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.laundry_wash_cycles
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('laundry_cycle_deletes');
    perform public.bump_daily_stat('laundry_cycle_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_laundry_wash_cycle(uuid)
  from public, anon;
grant execute on function public.delete_laundry_wash_cycle(uuid)
  to authenticated;

create or replace function public.admin_laundry_cycle_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryCyclePeopleNow', (select count(distinct user_id)
      from public.laundry_wash_cycles),
    'laundryCycleEntriesNow', (select count(*)
      from public.laundry_wash_cycles),
    'laundryCycleLogged',
      public.lifetime_stat('laundry_cycle_logged'),
    'laundryCycleLoggedToday',
      public.daily_stat('laundry_cycle_logged'),
    'laundryCycleEdits',
      public.lifetime_stat('laundry_cycle_edits'),
    'laundryCycleDeletes',
      public.lifetime_stat('laundry_cycle_deletes'),
    'laundryCycleViews',
      public.lifetime_stat('laundry_cycle_views'),
    'laundryCycleViewsToday',
      public.daily_stat('laundry_cycle_views'));
end;
$$;
revoke all on function public.admin_laundry_cycle_planner_stats()
  from public, anon;
grant execute on function public.admin_laundry_cycle_planner_stats()
  to authenticated;

-- Count-only: a meal diary was copied; meals clamped to the
-- caller's real diary size, never dishes or meals.
create or replace function public.record_mess_meal_diary_copy(
  p_meals integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('mess_meal_diary_enabled',
                           'mess_meal_diary_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from public.mess_meal_diary
  where user_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('mess_meal_diary_copies');
  perform public.bump_daily_stat('mess_meal_diary_copies');
  perform public.bump_lifetime_stat(
    'mess_meal_diary_copy_meals',
    least(greatest(coalesce(p_meals, 0), 0), v_real));
end;
$$;
revoke all on function public.record_mess_meal_diary_copy(integer)
  from public, anon;
grant execute on function public.record_mess_meal_diary_copy(integer)
  to authenticated;

create or replace function public.admin_mess_meal_diary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messMealDiaryCopies',
      public.lifetime_stat('mess_meal_diary_copies'),
    'messMealDiaryCopiesToday',
      public.daily_stat('mess_meal_diary_copies'),
    'messMealDiaryCopyMeals',
      public.lifetime_stat('mess_meal_diary_copy_meals'));
end;
$$;
revoke all on function public.admin_mess_meal_diary_copy_stats()
  from public, anon;
grant execute on function public.admin_mess_meal_diary_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
