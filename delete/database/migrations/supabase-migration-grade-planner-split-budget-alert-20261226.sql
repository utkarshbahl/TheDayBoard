-- Academics grade planner (v429 BIG) + Split budget alert line
-- (v429 SMALL). Plans are private own-only rows; Admin sees counts
-- only, never anyone's grades, budgets or amounts, and no counts
-- are public. Budget alert views are count-only.

insert into public.site_settings (key, value) values
  ('grade_planner_enabled', 'true'),
  ('split_budget_alert_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.grade_planner (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_cgpa numeric(4, 2) not null check (current_cgpa between 0 and 10),
  credits_done numeric(6, 2) not null check (credits_done >= 0 and credits_done <= 400),
  target_cgpa numeric(4, 2) not null check (target_cgpa between 0 and 10),
  credits_left numeric(6, 2) not null check (credits_left > 0 and credits_left <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.grade_planner enable row level security;
revoke all on public.grade_planner from public, anon, authenticated;

create table if not exists public.grade_planner_daily (
  day date primary key,
  saves bigint not null default 0 check (saves >= 0)
);
alter table public.grade_planner_daily enable row level security;
revoke all on public.grade_planner_daily from public, anon, authenticated;

create table if not exists public.split_budget_alert_daily (
  day date primary key,
  views bigint not null default 0 check (views >= 0)
);
alter table public.split_budget_alert_daily enable row level security;
revoke all on public.split_budget_alert_daily from public, anon, authenticated;

create or replace function public.my_grade_planner()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'grade_planner_enabled' and value = 'false'),
    'plan', (select jsonb_build_object(
        'currentCgpa', g.current_cgpa, 'creditsDone', g.credits_done,
        'targetCgpa', g.target_cgpa, 'creditsLeft', g.credits_left)
      from public.grade_planner g where g.user_id = v_me));
end;
$$;
revoke all on function public.my_grade_planner() from public, anon;
grant execute on function public.my_grade_planner() to authenticated;

create or replace function public.save_grade_planner(
  p_current_cgpa numeric, p_credits_done numeric,
  p_target_cgpa numeric, p_credits_left numeric)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.grade_planner;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'grade_planner_enabled' and value = 'false') then
    raise exception 'Grade planner is currently turned off';
  end if;
  if p_current_cgpa is null or p_current_cgpa not between 0 and 10
     or p_target_cgpa is null or p_target_cgpa not between 0 and 10
     or p_credits_done is null or p_credits_done < 0 or p_credits_done > 400
     or p_credits_left is null or p_credits_left <= 0 or p_credits_left > 400 then
    raise exception 'Check the plan and try again';
  end if;
  insert into public.grade_planner
    (user_id, current_cgpa, credits_done, target_cgpa, credits_left)
  values (v_me, round(p_current_cgpa, 2), round(p_credits_done, 2),
          round(p_target_cgpa, 2), round(p_credits_left, 2))
  on conflict (user_id) do update
    set current_cgpa = excluded.current_cgpa,
        credits_done = excluded.credits_done,
        target_cgpa = excluded.target_cgpa,
        credits_left = excluded.credits_left,
        updated_at = now()
  returning * into v_row;
  insert into public.grade_planner_daily (day, saves)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set saves = public.grade_planner_daily.saves + 1;
  perform public.bump_lifetime_stat('grade_planner_saves');
  return jsonb_build_object('plan', jsonb_build_object(
    'currentCgpa', v_row.current_cgpa, 'creditsDone', v_row.credits_done,
    'targetCgpa', v_row.target_cgpa, 'creditsLeft', v_row.credits_left));
end;
$$;
revoke all on function public.save_grade_planner(numeric, numeric, numeric, numeric)
  from public, anon;
grant execute on function public.save_grade_planner(numeric, numeric, numeric, numeric)
  to authenticated;

create or replace function public.delete_grade_planner()
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.grade_planner where user_id = v_me;
end;
$$;
revoke all on function public.delete_grade_planner() from public, anon;
grant execute on function public.delete_grade_planner() to authenticated;

create or replace function public.admin_grade_planner_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'gradePlannerPeopleNow', (select count(*) from public.grade_planner),
    'gradePlannerSaves', public.lifetime_stat('grade_planner_saves'),
    'gradePlannerSavesToday', coalesce((select saves
      from public.grade_planner_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_grade_planner_stats() from public, anon;
grant execute on function public.admin_grade_planner_stats() to authenticated;

create or replace function public.record_split_budget_alert_view()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_budget_alert_enabled' and value = 'false') then
    return;
  end if;
  insert into public.split_budget_alert_daily (day, views)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set views = public.split_budget_alert_daily.views + 1;
  perform public.bump_lifetime_stat('split_budget_alert_views');
end;
$$;
revoke all on function public.record_split_budget_alert_view() from public, anon;
grant execute on function public.record_split_budget_alert_view() to authenticated;

create or replace function public.admin_split_budget_alert_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitBudgetAlertViews',
      public.lifetime_stat('split_budget_alert_views'),
    'splitBudgetAlertViewsToday', coalesce((select views
      from public.split_budget_alert_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_split_budget_alert_stats() from public, anon;
grant execute on function public.admin_split_budget_alert_stats() to authenticated;
