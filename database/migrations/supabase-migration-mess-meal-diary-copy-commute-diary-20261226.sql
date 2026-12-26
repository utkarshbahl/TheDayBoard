-- Mess personal meal diary + favourites week plan (v531 BIG) +
-- Bus copy commute diary (v531 SMALL). The meal diary is
-- own-only and private: log meals you actually ate (date,
-- meal, dishes picked from that day's menu or typed yourself),
-- weekly summary (meals this week, most-eaten dish), edit/
-- delete your own entries. No ratings; nobody else sees a
-- diary and Admin sees counts only, never dishes or meals.
-- Copy commute diary is clipboard-only on the device; only
-- counts of copies and trips in them are recorded (clamped to
-- the caller's real diary), never routes or times. Lifetime
-- counters only grow.

insert into public.site_settings (key, value) values
  ('mess_meal_diary_enabled', 'true'),
  ('bus_commute_diary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('mess_meal_diary_logged', 0),
  ('mess_meal_diary_edits', 0),
  ('mess_meal_diary_deletes', 0),
  ('mess_meal_diary_views', 0),
  ('bus_commute_diary_copies', 0),
  ('bus_commute_diary_copy_trips', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_meal_diary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  meal_date date not null,
  meal text not null check (char_length(meal) between 1 and 40),
  dishes text[] not null check (
    cardinality(dishes) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mess_meal_diary_user_idx
  on public.mess_meal_diary (user_id, meal_date desc);
alter table public.mess_meal_diary enable row level security;
revoke all on public.mess_meal_diary
  from public, anon, authenticated;

-- Own diary, newest meal first, with own weekly summary.
-- Favourites on today's menu and planned picks are worked out
-- on the device from the person's own favourites/plan. Off
-- returns enabled=false and no entries. p_count_view counts
-- one view per visit (client-flagged).
create or replace function public.my_mess_meal_diary(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'mess_meal_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('mess_meal_diary_views');
    perform public.bump_daily_stat('mess_meal_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*) from public.mess_meal_diary
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.meal_date, 'meal', e.meal,
               'dishes', to_jsonb(e.dishes))
             order by e.meal_date desc, e.created_at desc)
      from (select * from public.mess_meal_diary
            where user_id = v_me
            order by meal_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'weekMeals', (select count(*) from public.mess_meal_diary
                    where user_id = v_me
                      and meal_date between v_week and v_week + 6),
      'total', (select count(*) from public.mess_meal_diary
                where user_id = v_me),
      'mostDish', (select dish from (
                     select unnest(dishes) as dish, meal_date
                     from public.mess_meal_diary
                     where user_id = v_me) all_dishes
                   group by dish
                   order by count(*) desc, max(meal_date) desc, dish
                   limit 1),
      'mostDishCount', coalesce((
        select count(*) from (
          select unnest(dishes) as dish
          from public.mess_meal_diary where user_id = v_me) d
        group by dish order by count(*) desc limit 1), 0)));
end;
$$;
revoke all on function
  public.my_mess_meal_diary(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_mess_meal_diary(integer, integer, boolean)
  to authenticated;

-- Log a new own meal, or edit an own entry when p_id is
-- given. Dishes are trimmed, deduped (case-insensitive) and
-- capped server-side. Off blocks saving.
create or replace function public.save_mess_meal_diary(
  p_id uuid default null, p_date date default null,
  p_meal text default '', p_dishes text[] default '{}')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_meal text := trim(coalesce(p_meal, ''));
  v_dishes text[];
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'mess_meal_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select array_agg(dish order by first_seen) into v_dishes
  from (
    select min(ord) as first_seen,
           (array_agg(trimmed order by ord))[1] as dish
    from (
      select ord,
             regexp_replace(trim(d), '\s+', ' ', 'g') as trimmed
      from unnest(coalesce(p_dishes, '{}')) with ordinality
        as u(d, ord)
    ) cleaned
    where char_length(trimmed) between 1 and 80
    group by lower(trimmed)
    order by min(ord)
    limit 20
  ) deduped;
  if char_length(v_meal) not between 1 and 40
     or p_date is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 1
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660
     or v_dishes is null or cardinality(v_dishes) = 0 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.mess_meal_diary
    set meal_date = p_date, meal = v_meal, dishes = v_dishes,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('mess_meal_diary_edits');
    perform public.bump_daily_stat('mess_meal_diary_edits');
    return jsonb_build_object('ok', true, 'id', v_id, 'edited', true);
  end if;
  insert into public.mess_meal_diary
    (user_id, meal_date, meal, dishes)
  values (v_me, p_date, v_meal, v_dishes)
  returning id into v_id;
  perform public.bump_lifetime_stat('mess_meal_diary_logged');
  perform public.bump_daily_stat('mess_meal_diary_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_mess_meal_diary(
  uuid, date, text, text[]) from public, anon;
grant execute on function public.save_mess_meal_diary(
  uuid, date, text, text[]) to authenticated;

-- Delete an own entry. Always works, even when off, so a
-- diary can always be tidied; only a real delete is counted.
create or replace function public.delete_mess_meal_diary(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.mess_meal_diary
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('mess_meal_diary_deletes');
    perform public.bump_daily_stat('mess_meal_diary_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_mess_meal_diary(uuid)
  from public, anon;
grant execute on function public.delete_mess_meal_diary(uuid)
  to authenticated;

create or replace function public.admin_mess_meal_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messMealDiaryPeopleNow', (select count(distinct user_id)
      from public.mess_meal_diary),
    'messMealDiaryEntriesNow', (select count(*)
      from public.mess_meal_diary),
    'messMealDiaryLogged',
      public.lifetime_stat('mess_meal_diary_logged'),
    'messMealDiaryLoggedToday',
      public.daily_stat('mess_meal_diary_logged'),
    'messMealDiaryEdits',
      public.lifetime_stat('mess_meal_diary_edits'),
    'messMealDiaryDeletes',
      public.lifetime_stat('mess_meal_diary_deletes'),
    'messMealDiaryViews',
      public.lifetime_stat('mess_meal_diary_views'),
    'messMealDiaryViewsToday',
      public.daily_stat('mess_meal_diary_views'));
end;
$$;
revoke all on function public.admin_mess_meal_diary_stats()
  from public, anon;
grant execute on function public.admin_mess_meal_diary_stats()
  to authenticated;

-- Count-only: a commute diary was copied; trips clamped to
-- the caller's real diary size, never routes or times.
create or replace function public.record_bus_commute_diary_copy(
  p_trips integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('bus_commute_diary_enabled',
                           'bus_commute_diary_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from public.bus_commute_diary
  where user_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('bus_commute_diary_copies');
  perform public.bump_daily_stat('bus_commute_diary_copies');
  perform public.bump_lifetime_stat(
    'bus_commute_diary_copy_trips',
    least(greatest(coalesce(p_trips, 0), 0), v_real));
end;
$$;
revoke all on function
  public.record_bus_commute_diary_copy(integer)
  from public, anon;
grant execute on function
  public.record_bus_commute_diary_copy(integer)
  to authenticated;

create or replace function
  public.admin_bus_commute_diary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busCommuteDiaryCopies',
      public.lifetime_stat('bus_commute_diary_copies'),
    'busCommuteDiaryCopiesToday',
      public.daily_stat('bus_commute_diary_copies'),
    'busCommuteDiaryCopyTrips',
      public.lifetime_stat('bus_commute_diary_copy_trips'));
end;
$$;
revoke all on function
  public.admin_bus_commute_diary_copy_stats()
  from public, anon;
grant execute on function
  public.admin_bus_commute_diary_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
