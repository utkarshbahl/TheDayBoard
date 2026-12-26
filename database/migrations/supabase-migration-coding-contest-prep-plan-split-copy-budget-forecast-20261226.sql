-- Coding contest prep plan (v496 BIG) + Split copy budget
-- forecast (v496 SMALL). The prep plan is built on the device
-- from each person's next upcoming contest and their own DSA
-- topic statuses; only a count of plans seen is recorded,
-- never contests or topics. Copying the forecast is
-- clipboard-only on the device; only a count of real copies
-- is recorded, never categories or amounts. Lifetime
-- counters only grow.

insert into public.site_settings (key, value) values
  ('coding_contest_prep_plan_enabled', 'true'),
  ('split_budget_forecast_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_contest_prep_plans', 0),
  ('split_budget_forecast_copies', 0)
on conflict (stat_key) do nothing;

-- Count-only: contests and topics never leave the device.
create or replace function public.record_coding_contest_prep_plan()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('coding_contests_enabled',
                           'coding_contest_prep_plan_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('coding_contest_prep_plans');
  perform public.bump_daily_stat('coding_contest_prep_plans');
end;
$$;
revoke all on function public.record_coding_contest_prep_plan()
  from public, anon;
grant execute on function public.record_coding_contest_prep_plan()
  to authenticated;

create or replace function public.admin_coding_contest_prep_plan_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestPrepPlans',
      public.lifetime_stat('coding_contest_prep_plans'),
    'contestPrepPlansToday',
      public.daily_stat('coding_contest_prep_plans'));
end;
$$;
revoke all on function public.admin_coding_contest_prep_plan_stats()
  from public, anon;
grant execute on function public.admin_coding_contest_prep_plan_stats()
  to authenticated;

-- Count-only: categories and amounts never leave the device.
create or replace function public.record_split_budget_forecast_copy()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_enabled', 'split_budgets_enabled',
                           'split_budget_forecast_enabled',
                           'split_budget_forecast_copy_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_budget_forecast_copies');
  perform public.bump_daily_stat('split_budget_forecast_copies');
end;
$$;
revoke all on function public.record_split_budget_forecast_copy()
  from public, anon;
grant execute on function public.record_split_budget_forecast_copy()
  to authenticated;

create or replace function public.admin_split_budget_forecast_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBudgetForecastCopies',
      public.lifetime_stat('split_budget_forecast_copies'),
    'splitBudgetForecastCopiesToday',
      public.daily_stat('split_budget_forecast_copies'));
end;
$$;
revoke all on function public.admin_split_budget_forecast_copy_stats()
  from public, anon;
grant execute on function public.admin_split_budget_forecast_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
