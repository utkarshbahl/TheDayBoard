-- About feature directory (v565 BIG) + Admin copy group
-- overview (v565 SMALL). The directory itself is static
-- registry data (features in site-sections.js, labels in
-- ABOUT.featureDirectory); only counts of views, searches
-- and feature/section opens are recorded, never search
-- text, and no counts are shown publicly. Copy overview
-- is Admin-only, clipboard-only aggregate lines; only
-- counts of copies and lines are recorded, never the
-- copied text. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('about_feature_directory_enabled', 'true'),
  ('admin_group_plans_overview_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('about_feature_directory_views', 0),
  ('about_feature_directory_searches', 0),
  ('about_feature_directory_feature_opens', 0),
  ('about_feature_directory_section_opens', 0),
  ('admin_group_plans_overview_copies', 0),
  ('admin_group_plans_overview_copy_lines', 0)
on conflict (stat_key) do nothing;

create or replace function
  public.about_feature_directory_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'about_feature_directory_enabled'
      and value = 'false');
$$;
revoke all on function
  public.about_feature_directory_enabled()
  from public, anon, authenticated;

create or replace function
  public.admin_group_plans_overview_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.admin_group_plans_overview_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'admin_group_plans_overview_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.admin_group_plans_overview_copy_enabled()
  from public, anon, authenticated;

-- Directory use: public page, count-only, action whitelist.
create or replace function
  public.record_about_feature_directory(p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if not public.about_feature_directory_enabled()
      or p_action is null
      or p_action not in
        ('view', 'search', 'feature', 'section') then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'about_feature_directory_' || case p_action
      when 'view' then 'views'
      when 'search' then 'searches'
      when 'feature' then 'feature_opens'
      else 'section_opens' end);
  if p_action in ('view', 'search') then
    perform public.bump_daily_stat(
      'about_feature_directory_' || case p_action
        when 'view' then 'views' else 'searches' end);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_about_feature_directory(text) from public;
grant execute on function
  public.record_about_feature_directory(text)
  to anon, authenticated;

create or replace function
  public.admin_about_feature_directory_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'aboutDirectoryViews', public.lifetime_stat(
      'about_feature_directory_views'),
    'aboutDirectoryViewsToday', public.daily_stat(
      'about_feature_directory_views'),
    'aboutDirectorySearches', public.lifetime_stat(
      'about_feature_directory_searches'),
    'aboutDirectorySearchesToday', public.daily_stat(
      'about_feature_directory_searches'),
    'aboutDirectoryFeatureOpens', public.lifetime_stat(
      'about_feature_directory_feature_opens'),
    'aboutDirectorySectionOpens', public.lifetime_stat(
      'about_feature_directory_section_opens'));
end;
$$;
revoke all on function
  public.admin_about_feature_directory_stats()
  from public, anon;
grant execute on function
  public.admin_about_feature_directory_stats()
  to authenticated;

-- Copy overview: Admin only, count-only, lines bounded.
create or replace function
  public.record_admin_group_plans_overview_copy(
    p_lines integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not public.admin_group_plans_overview_copy_enabled()
      or p_lines is null or p_lines < 1 or p_lines > 1000 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'admin_group_plans_overview_copies');
  perform public.bump_daily_stat(
    'admin_group_plans_overview_copies');
  perform public.bump_lifetime_stat(
    'admin_group_plans_overview_copy_lines', p_lines);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_admin_group_plans_overview_copy(integer)
  from public, anon;
grant execute on function
  public.record_admin_group_plans_overview_copy(integer)
  to authenticated;

create or replace function
  public.admin_group_plans_overview_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlansOverviewCopies', public.lifetime_stat(
      'admin_group_plans_overview_copies'),
    'groupPlansOverviewCopiesToday', public.daily_stat(
      'admin_group_plans_overview_copies'),
    'groupPlansOverviewCopyLines', public.lifetime_stat(
      'admin_group_plans_overview_copy_lines'));
end;
$$;
revoke all on function
  public.admin_group_plans_overview_copy_stats()
  from public, anon;
grant execute on function
  public.admin_group_plans_overview_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
