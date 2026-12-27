-- Split savings goal forecast (v501 BIG) + Jam copy queue
-- fairness (v501 SMALL). The forecast is built on the device
-- from the person's own goals; the server only records counts
-- of views and own goals covered, never titles or amounts.
-- Copying the fairness report is clipboard-only; the server
-- checks room membership and records a count of real copies,
-- never names, counts or which room. Lifetime counters grow.

insert into public.site_settings (key, value) values
  ('split_goals_forecast_enabled', 'true'),
  ('jam_queue_fairness_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_goals_forecast_views', 0),
  ('split_goals_forecast_goals', 0),
  ('jam_queue_fairness_copies', 0)
on conflict (stat_key) do nothing;

-- Same own-only goals as before, plus the forecast flag.
create or replace function public.my_split_goals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', not exists (select 1 from public.site_settings
      where key = 'split_goals_enabled' and value = 'false'),
    'forecastEnabled', not exists (select 1 from public.site_settings
      where key = 'split_goals_forecast_enabled' and value = 'false'),
    'goals', coalesce((
      select jsonb_agg(public.split_goal_json(g)
        order by g.created_at)
      from public.split_savings_goals g where g.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_goals() from public, anon;
grant execute on function public.my_split_goals() to authenticated;

create or replace function public.record_split_goals_forecast_view()
returns void language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_goals_forecast_enabled',
                           'split_goals_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_goals_forecast_views');
  perform public.bump_daily_stat('split_goals_forecast_views');
  perform public.bump_lifetime_stat('split_goals_forecast_goals',
    (select count(*)::integer from public.split_savings_goals
      where user_id = v_me));
end;
$$;
revoke all on function public.record_split_goals_forecast_view()
  from public, anon;
grant execute on function public.record_split_goals_forecast_view()
  to authenticated;

create or replace function public.admin_split_goals_forecast_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGoalsForecastViews',
      public.lifetime_stat('split_goals_forecast_views'),
    'splitGoalsForecastViewsToday',
      public.daily_stat('split_goals_forecast_views'),
    'splitGoalsForecastGoals',
      public.lifetime_stat('split_goals_forecast_goals'));
end;
$$;
revoke all on function public.admin_split_goals_forecast_stats()
  from public, anon;
grant execute on function public.admin_split_goals_forecast_stats()
  to authenticated;

create or replace function public.record_jam_queue_fairness_copy(
  p_room_code text)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text := upper(trim(coalesce(p_room_code, '')));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key in ('jam_queue_fairness_copy_enabled',
                           'jam_queue_fairness_enabled')
               and value = 'false') then
    return;
  end if;
  if not exists (
    select 1 from public.listening_rooms r
     where r.code = v_code and r.expires_at > now()
       and (r.host_id = v_me or exists (
         select 1 from public.listening_members m
          where m.room_code = r.code and m.user_id = v_me
            and m.last_seen_at > now() - interval '10 minutes')))
  then
    return;
  end if;
  perform public.bump_lifetime_stat('jam_queue_fairness_copies');
  perform public.bump_daily_stat('jam_queue_fairness_copies');
end;
$$;
revoke all on function public.record_jam_queue_fairness_copy(text)
  from public, anon;
grant execute on function public.record_jam_queue_fairness_copy(text)
  to authenticated;

create or replace function public.admin_jam_queue_fairness_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueFairnessCopies',
      public.lifetime_stat('jam_queue_fairness_copies'),
    'jamQueueFairnessCopiesToday',
      public.daily_stat('jam_queue_fairness_copies'));
end;
$$;
revoke all on function public.admin_jam_queue_fairness_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_fairness_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
