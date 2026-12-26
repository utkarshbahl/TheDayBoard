-- Search feature directory (v566 BIG) + About copy
-- features (v566 SMALL). Feature results are static
-- registry data (features in site-sections.js, labels in
-- SEARCH.featureDirectory) grouped by section in the
-- palette; copy features is clipboard-only shown-features
-- text on the About directory. Only counts of searches,
-- results, groups, opens, copies, lines and features in
-- copies are recorded, never the query or copied text,
-- and no counts are shown publicly. Lifetime counters
-- only grow.

insert into public.site_settings (key, value) values
  ('search_feature_directory_enabled', 'true'),
  ('about_feature_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('search_feature_directory_searches', 0),
  ('search_feature_directory_results', 0),
  ('search_feature_directory_groups', 0),
  ('search_feature_directory_opens', 0),
  ('about_feature_copy_copies', 0),
  ('about_feature_copy_features', 0),
  ('about_feature_copy_lines', 0)
on conflict (stat_key) do nothing;

create or replace function
  public.search_feature_directory_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'search_feature_directory_enabled'
      and value = 'false');
$$;
revoke all on function
  public.search_feature_directory_enabled()
  from public, anon, authenticated;

create or replace function
  public.about_feature_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.about_feature_directory_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'about_feature_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.about_feature_copy_enabled()
  from public, anon, authenticated;

-- Palette feature search: public, count-only, bounded.
create or replace function
  public.record_search_feature_directory(
    p_action text, p_results integer, p_groups integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if not public.search_feature_directory_enabled()
      or p_action is null
      or p_action not in ('search', 'open') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'open' then
    perform public.bump_lifetime_stat(
      'search_feature_directory_opens');
    return jsonb_build_object('ok', true);
  end if;
  if p_results is null or p_results < 0 or p_results > 1000
      or p_groups is null or p_groups < 0 or p_groups > 100 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'search_feature_directory_searches');
  perform public.bump_daily_stat(
    'search_feature_directory_searches');
  if p_results > 0 then
    perform public.bump_lifetime_stat(
      'search_feature_directory_results', p_results);
  end if;
  if p_groups > 0 then
    perform public.bump_lifetime_stat(
      'search_feature_directory_groups', p_groups);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_search_feature_directory(text, integer, integer)
  from public;
grant execute on function
  public.record_search_feature_directory(text, integer, integer)
  to anon, authenticated;

create or replace function
  public.admin_search_feature_directory_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'featureSearches', public.lifetime_stat(
      'search_feature_directory_searches'),
    'featureSearchesToday', public.daily_stat(
      'search_feature_directory_searches'),
    'featureSearchResults', public.lifetime_stat(
      'search_feature_directory_results'),
    'featureSearchGroups', public.lifetime_stat(
      'search_feature_directory_groups'),
    'featureSearchOpens', public.lifetime_stat(
      'search_feature_directory_opens'));
end;
$$;
revoke all on function
  public.admin_search_feature_directory_stats()
  from public, anon;
grant execute on function
  public.admin_search_feature_directory_stats()
  to authenticated;

-- Copy features: public page, count-only, bounded.
create or replace function
  public.record_about_feature_copy(
    p_lines integer, p_features integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if not public.about_feature_copy_enabled()
      or p_lines is null or p_lines < 1 or p_lines > 1000
      or p_features is null or p_features < 1
      or p_features > 1000 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'about_feature_copy_copies');
  perform public.bump_daily_stat(
    'about_feature_copy_copies');
  perform public.bump_lifetime_stat(
    'about_feature_copy_features', p_features);
  perform public.bump_lifetime_stat(
    'about_feature_copy_lines', p_lines);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_about_feature_copy(integer, integer)
  from public;
grant execute on function
  public.record_about_feature_copy(integer, integer)
  to anon, authenticated;

create or replace function
  public.admin_about_feature_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'aboutFeatureCopies', public.lifetime_stat(
      'about_feature_copy_copies'),
    'aboutFeatureCopiesToday', public.daily_stat(
      'about_feature_copy_copies'),
    'aboutFeatureCopyFeatures', public.lifetime_stat(
      'about_feature_copy_features'),
    'aboutFeatureCopyLines', public.lifetime_stat(
      'about_feature_copy_lines'));
end;
$$;
revoke all on function
  public.admin_about_feature_copy_stats()
  from public, anon;
grant execute on function
  public.admin_about_feature_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
