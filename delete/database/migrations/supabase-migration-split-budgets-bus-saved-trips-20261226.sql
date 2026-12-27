-- Split monthly budgets (v418 BIG) + Bus planner saved trips
-- (v418 SMALL). Budgets are own-only: each person keeps their own
-- monthly budget per expense category; nobody else can read it and
-- no counts are public. Saved trips stay on the device; the record
-- RPC bumps counters only, never anyone's stops.

insert into public.site_settings (key, value) values
  ('split_budgets_enabled', 'true'),
  ('bus_saved_trips_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.split_budgets (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in
    ('Food', 'Travel', 'Groceries', 'Entertainment', 'Shopping',
     'Bills', 'Other')),
  amount numeric not null check (amount > 0 and amount <= 10000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);
alter table public.split_budgets enable row level security;
revoke all on public.split_budgets from public, anon, authenticated;

create table if not exists public.split_budgets_daily (
  day date primary key,
  sets bigint not null default 0 check (sets >= 0)
);
alter table public.split_budgets_daily enable row level security;
revoke all on public.split_budgets_daily
  from public, anon, authenticated;

create table if not exists public.bus_saved_trips_daily (
  day date primary key,
  saves bigint not null default 0 check (saves >= 0)
);
alter table public.bus_saved_trips_daily enable row level security;
revoke all on public.bus_saved_trips_daily
  from public, anon, authenticated;

create or replace function public.my_split_budgets()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object('budgets', coalesce((
    select jsonb_agg(jsonb_build_object(
      'category', category, 'amount', amount) order by category)
    from public.split_budgets where user_id = v_me),
    '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_budgets() from public, anon;
grant execute on function public.my_split_budgets() to authenticated;

create or replace function public.set_split_budget(
  p_category text, p_amount numeric)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_category text := trim(coalesce(p_category, ''));
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_budgets_enabled'
               and value = 'false') then
    raise exception 'Monthly budgets are currently turned off';
  end if;
  if v_category not in ('Food', 'Travel', 'Groceries',
      'Entertainment', 'Shopping', 'Bills', 'Other') then
    raise exception 'Pick a category';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 then
    raise exception 'Enter a budget amount above zero';
  end if;
  insert into public.split_budgets (user_id, category, amount)
  values (v_me, v_category, round(p_amount, 2))
  on conflict (user_id, category) do update
    set amount = excluded.amount, updated_at = now();
  insert into public.split_budgets_daily (day, sets)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set sets = public.split_budgets_daily.sets + 1;
  perform public.bump_lifetime_stat('split_budgets_set');
  return jsonb_build_object('category', v_category,
    'amount', round(p_amount, 2));
end;
$$;
revoke all on function public.set_split_budget(text, numeric)
  from public, anon;
grant execute on function public.set_split_budget(text, numeric)
  to authenticated;

-- Removing your own budget always works, even if budgets are off.
create or replace function public.delete_split_budget(p_category text)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.split_budgets
   where user_id = v_me and category = trim(coalesce(p_category, ''));
end;
$$;
revoke all on function public.delete_split_budget(text)
  from public, anon;
grant execute on function public.delete_split_budget(text)
  to authenticated;

create or replace function public.admin_split_budget_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBudgetUsers', (select count(distinct user_id)
      from public.split_budgets),
    'splitBudgetsNow', (select count(*) from public.split_budgets),
    'splitBudgetsSet',
      public.lifetime_stat('split_budgets_set'),
    'splitBudgetsSetToday', coalesce((select sets
      from public.split_budgets_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_split_budget_stats()
  from public, anon;
grant execute on function public.admin_split_budget_stats()
  to authenticated;

create or replace function public.record_bus_saved_trip()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'bus_saved_trips_enabled'
               and value = 'false') then
    raise exception 'Bus saved trips are currently turned off';
  end if;
  insert into public.bus_saved_trips_daily (day, saves)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set saves = public.bus_saved_trips_daily.saves + 1;
  perform public.bump_lifetime_stat('bus_saved_trips');
end;
$$;
revoke all on function public.record_bus_saved_trip() from public;
grant execute on function public.record_bus_saved_trip()
  to anon, authenticated;

create or replace function public.admin_bus_saved_trip_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedTrips', public.lifetime_stat('bus_saved_trips'),
    'busSavedTripsToday', coalesce((select saves
      from public.bus_saved_trips_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_bus_saved_trip_stats()
  from public, anon;
grant execute on function public.admin_bus_saved_trip_stats()
  to authenticated;

notify pgrst, 'reload schema';
