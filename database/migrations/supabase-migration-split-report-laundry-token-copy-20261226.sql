-- Split monthly report (v438 BIG) + Laundry token copy (v438 SMALL).
-- The report is computed on the person's device from their own
-- expense list; only a count of views is recorded here, never
-- categories, people or amounts. Copying a token copies plain
-- text on the device; only a count of copies is recorded, never
-- the token. Lifetime counters only ever grow; no public counts.

insert into public.site_settings (key, value) values
  ('split_report_enabled', 'true'),
  ('laundry_token_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_report_views', 0),
  ('laundry_token_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.record_split_report_view()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_report_enabled', 'split_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_report_views');
  perform public.bump_daily_stat('split_report_views');
end;
$$;
revoke all on function public.record_split_report_view()
  from public, anon;
grant execute on function public.record_split_report_view()
  to authenticated;

create or replace function public.admin_split_report_stats()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitReportViews',
      public.lifetime_stat('split_report_views'),
    'splitReportViewsToday',
      public.daily_stat('split_report_views'));
end;
$$;
revoke all on function public.admin_split_report_stats()
  from public, anon;
grant execute on function public.admin_split_report_stats()
  to authenticated;

create or replace function public.record_laundry_token_copy()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'laundry_token_copy_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('laundry_token_copies');
  perform public.bump_daily_stat('laundry_token_copies');
end;
$$;
revoke all on function public.record_laundry_token_copy()
  from public, anon;
grant execute on function public.record_laundry_token_copy()
  to authenticated;

create or replace function public.admin_laundry_token_copy_stats()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryTokenCopies',
      public.lifetime_stat('laundry_token_copies'),
    'laundryTokenCopiesToday',
      public.daily_stat('laundry_token_copies'));
end;
$$;
revoke all on function public.admin_laundry_token_copy_stats()
  from public, anon;
grant execute on function public.admin_laundry_token_copy_stats()
  to authenticated;
