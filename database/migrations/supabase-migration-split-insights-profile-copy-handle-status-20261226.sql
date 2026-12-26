-- Split monthly category insights (v478 BIG) + Profile copy
-- @username + status (v478 SMALL). Insights are worked out on
-- the person's device from their own expenses only; the server
-- records only a count of views and category rows shown, never
-- categories or amounts, and no counts are public. The profile
-- copy is clipboard-only on the device (no link, nothing sent);
-- only a count of copies is recorded, never the username or
-- status. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('split_insights_enabled', 'true'),
  ('profile_copy_handle_status_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_insights_views', 0),
  ('split_insights_categories_shown', 0),
  ('profile_handle_status_copies', 0)
on conflict (stat_key) do nothing;

create or replace function public.split_insights_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('split_insights_enabled', 'split_enabled')
      and value = 'false');
$$;
revoke all on function public.split_insights_enabled()
  from public, anon, authenticated;

-- Count-only: insights were viewed. Off blocks counting.
create or replace function public.record_split_insights_view(
  p_categories integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if not public.split_insights_enabled() then return; end if;
  perform public.bump_lifetime_stat('split_insights_views');
  perform public.bump_daily_stat('split_insights_views');
  perform public.bump_lifetime_stat('split_insights_categories_shown',
    greatest(0, least(coalesce(p_categories, 0), 50)));
end;
$$;
revoke all on function public.record_split_insights_view(integer)
  from public, anon;
grant execute on function public.record_split_insights_view(integer)
  to authenticated;

create or replace function public.admin_split_insights_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitInsightsViews', public.lifetime_stat('split_insights_views'),
    'splitInsightsViewsToday', public.daily_stat('split_insights_views'),
    'splitInsightsCategoriesShown',
      public.lifetime_stat('split_insights_categories_shown'));
end; $$;
revoke all on function public.admin_split_insights_stats()
  from public, anon;
grant execute on function public.admin_split_insights_stats()
  to authenticated;

create or replace function public.profile_copy_handle_status_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('profile_copy_handle_status_enabled',
                  'profile_status_enabled')
      and value = 'false');
$$;
revoke all on function public.profile_copy_handle_status_enabled()
  from public, anon, authenticated;

-- Count-only: @username + status was copied. Off blocks counting.
create or replace function public.record_profile_copy_handle_status()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if not public.profile_copy_handle_status_enabled() then return; end if;
  perform public.bump_lifetime_stat('profile_handle_status_copies');
  perform public.bump_daily_stat('profile_handle_status_copies');
end;
$$;
revoke all on function public.record_profile_copy_handle_status()
  from public, anon;
grant execute on function public.record_profile_copy_handle_status()
  to authenticated;

create or replace function public.admin_profile_copy_handle_status_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'profileHandleStatusCopies',
      public.lifetime_stat('profile_handle_status_copies'),
    'profileHandleStatusCopiesToday',
      public.daily_stat('profile_handle_status_copies'));
end; $$;
revoke all on function public.admin_profile_copy_handle_status_stats()
  from public, anon;
grant execute on function public.admin_profile_copy_handle_status_stats()
  to authenticated;
