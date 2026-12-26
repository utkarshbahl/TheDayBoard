-- Laundry personal history + best time (v483 BIG) + Dates copy
-- month events (v483 SMALL). The laundry summary is worked out
-- on the device from your own past tokens only; only a count of
-- summaries shown is recorded, never tokens, days or times.
-- Copy month is clipboard text of the month on screen; count-only,
-- never the month or events.

insert into public.site_settings (key, value) values
  ('laundry_personal_history_enabled', 'true'),
  ('dates_copy_month_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.record_laundry_personal_history()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('laundry_personal_history_enabled',
                           'laundry_token_history_enabled')
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('laundry_personal_history_views');
  perform public.bump_daily_stat('laundry_personal_history_views');
end;
$$;
revoke all on function public.record_laundry_personal_history()
  from public, anon;
grant execute on function public.record_laundry_personal_history()
  to authenticated;

create or replace function public.admin_laundry_personal_history_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryPersonalHistoryViews',
      public.lifetime_stat('laundry_personal_history_views'),
    'laundryPersonalHistoryViewsToday',
      public.daily_stat('laundry_personal_history_views'));
end;
$$;
revoke all on function public.admin_laundry_personal_history_stats()
  from public, anon;
grant execute on function public.admin_laundry_personal_history_stats()
  to authenticated;

create or replace function public.record_dates_copy_month()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'dates_copy_month_enabled'
               and value = 'false') then return; end if;
  perform public.bump_lifetime_stat('dates_month_copies');
  perform public.bump_daily_stat('dates_month_copies');
end;
$$;
revoke all on function public.record_dates_copy_month()
  from public;
grant execute on function public.record_dates_copy_month()
  to anon, authenticated;

create or replace function public.admin_dates_copy_month_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesMonthCopies',
      public.lifetime_stat('dates_month_copies'),
    'datesMonthCopiesToday',
      public.daily_stat('dates_month_copies'));
end;
$$;
revoke all on function public.admin_dates_copy_month_stats()
  from public, anon;
grant execute on function public.admin_dates_copy_month_stats()
  to authenticated;

notify pgrst, 'reload schema';
