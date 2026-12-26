-- Split recurring forecast, next 30 days (v516 BIG) + Jam copy
-- listening goal (v516 SMALL). The forecast expands only the
-- caller's own recurring templates (paused left out) over the
-- next 30 days IST, with their equal share and what they pay
-- upfront as payer; only they see it. Goal copies are
-- clipboard-only on the device; only a count of real copies is
-- recorded, never the goal or minutes. Lifetime counters only
-- grow.

insert into public.site_settings (key, value) values
  ('split_recurring_forecast_enabled', 'true'),
  ('jam_listening_goal_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_recurring_forecast_views', 0),
  ('jam_listening_goal_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.split_recurring_forecast_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_recurring_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_recurring_forecast_enabled'
        and value = 'false');
$$;
revoke all on function public.split_recurring_forecast_enabled()
  from public, anon, authenticated;

-- Occurrences in [today, today + 30) IST for one person (or
-- everyone when p_me is null, for the Admin count only).
-- Stepping uses split_recurring_advance so the monthly anchor
-- day never drifts; templates due long ago are materialised
-- by my_split_recurring first, so a year back is a safe cap.
create or replace function public.split_recurring_forecast_due(
  p_me uuid)
returns table (
  template_id uuid, title text, amount numeric, cadence text,
  due date, paid_by uuid, paid_by_username text,
  participant_count int)
language sql stable security definer set search_path = '' as $$
  with recursive tpl as (
    select t.*
    from public.split_recurring_templates t
    where not t.paused
      and (p_me is null or t.owner = p_me
           or p_me = any (t.participant_ids))
      and t.next_due < (now() at time zone 'Asia/Kolkata')::date + 30
      and t.next_due >= (now() at time zone 'Asia/Kolkata')::date - 366
  ), occ as (
    select id, title, amount, cadence, anchor_day, next_due as due,
           paid_by, people,
           coalesce(array_length(participant_ids, 1), 1) as n
    from tpl
    union all
    select id, title, amount, cadence, anchor_day,
           public.split_recurring_advance(due, cadence, anchor_day),
           paid_by, people, n
    from occ
    where public.split_recurring_advance(due, cadence, anchor_day)
      < (now() at time zone 'Asia/Kolkata')::date + 30
  )
  select id, title, amount, cadence, due, paid_by,
    (select p ->> 'username'
     from jsonb_array_elements(people) p
     where p ->> 'id' = paid_by::text limit 1),
    n
  from occ
  where due >= (now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.split_recurring_forecast_due(uuid)
  from public, anon, authenticated;

create or replace function public.my_split_recurring_forecast(
  p_count boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_due jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_recurring_forecast_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count, false) and exists (
      select 1 from public.split_recurring_templates
      where owner = v_me or v_me = any (participant_ids)) then
    perform public.bump_lifetime_stat(
      'split_recurring_forecast_views');
    perform public.bump_daily_stat('split_recurring_forecast_views');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'templateId', d.template_id, 'title', d.title,
      'amount', d.amount, 'cadence', d.cadence, 'date', d.due,
      'paidByUsername', d.paid_by_username,
      'youPay', d.paid_by = v_me,
      'yourShare', round(d.amount / d.participant_count, 2))
      order by d.due, d.title), '[]'::jsonb)
    into v_due
    from public.split_recurring_forecast_due(v_me) d;
  return jsonb_build_object(
    'enabled', true, 'days', 30, 'due', v_due,
    'total', coalesce((select sum(amount)
      from public.split_recurring_forecast_due(v_me)), 0),
    'yourShare', coalesce((select sum(
        round(amount / participant_count, 2))
      from public.split_recurring_forecast_due(v_me)), 0),
    'youPay', coalesce((select sum(amount)
      from public.split_recurring_forecast_due(v_me)
      where paid_by = v_me), 0));
end; $$;
revoke all on function public.my_split_recurring_forecast(boolean)
  from public, anon;
grant execute on function public.my_split_recurring_forecast(boolean)
  to authenticated;

create or replace function public.admin_split_recurring_forecast_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitRecurringForecastViews',
      public.lifetime_stat('split_recurring_forecast_views'),
    'splitRecurringForecastViewsToday',
      public.daily_stat('split_recurring_forecast_views'),
    'splitRecurringForecastDueNow',
      (select count(*)
       from public.split_recurring_forecast_due(null)));
end; $$;
revoke all on function public.admin_split_recurring_forecast_stats()
  from public, anon;
grant execute on function public.admin_split_recurring_forecast_stats()
  to authenticated;

-- Listening-goal payload now also reports copyEnabled (v516).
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
    'copyEnabled', not exists (select 1 from public.site_settings
      where key in ('jam_listening_goal_enabled',
                    'jam_listening_goal_copy_enabled',
                    'jam_my_history_enabled')
        and value = 'false'),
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

-- Count only; the goal and minutes never leave the device.
-- Needs the copy, goal and history features on, and a real
-- saved goal.
create or replace function public.record_jam_listening_goal_copy()
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_listening_goal_copy_enabled',
                           'jam_listening_goal_enabled',
                           'jam_my_history_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (select 1 from public.jam_listening_goals
                 where user_id = v_me) then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_listening_goal_copies');
  perform public.bump_daily_stat('jam_listening_goal_copies');
end;
$$;
revoke all on function public.record_jam_listening_goal_copy()
  from public, anon;
grant execute on function public.record_jam_listening_goal_copy()
  to authenticated;

create or replace function public.admin_jam_listening_goal_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamListeningGoalCopies',
      public.lifetime_stat('jam_listening_goal_copies'),
    'jamListeningGoalCopiesToday',
      public.daily_stat('jam_listening_goal_copies'));
end; $$;
revoke all on function public.admin_jam_listening_goal_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_listening_goal_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
