-- Admin feature directory overview (v569 BIG) +
-- Profile shortcut codes export/import (v569 SMALL).
-- The overview is Admin-only aggregate usage by section
-- and feature: pins and opens come from the existing
-- own-rows shortcut table, search hits and search opens
-- are counted into a user-free aggregate table when a
-- counted palette feature search matches registry
-- features or a feature result is opened. Registry
-- section/feature names only, never search text, never
-- who did it, and no counts are public. Shortcut codes
-- export copies the person's own pinned list as plain
-- text codes; import pins valid codes for that person
-- only, skipping duplicates and anything already
-- pinned. Only counts are recorded for Admin, never
-- the copied or pasted text. Lifetime counters only
-- ever grow. Labels mirror SEARCH.featureDirectory
-- .adminOverview and PROFILE.shortcutsManager
-- .exportImport in config.js.

insert into public.site_settings (key, value) values
  ('admin_feature_directory_overview_enabled', 'true'),
  ('profile_shortcuts_export_import_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('admin_feature_directory_overview_views', 0),
  ('profile_shortcuts_export_copies', 0),
  ('profile_shortcuts_export_lines', 0),
  ('profile_shortcuts_imports', 0),
  ('profile_shortcuts_imported', 0),
  ('profile_shortcuts_import_skipped', 0)
on conflict (stat_key) do nothing;

-- User-free search aggregate: one row per registry
-- feature, counts only. No direct access for anyone;
-- writes and the Admin read go through the RPCs below.
create table if not exists public.feature_directory_usage (
  section_id text not null
    check (section_id ~ '^[a-z][a-z-]{0,39}$'),
  feature_name text not null
    check (char_length(feature_name) between 1 and 80),
  search_hits bigint not null default 0
    check (search_hits >= 0),
  search_opens bigint not null default 0
    check (search_opens >= 0),
  updated_at timestamptz not null default now(),
  primary key (section_id, feature_name)
);
alter table public.feature_directory_usage
  enable row level security;
revoke all on public.feature_directory_usage
  from public, anon, authenticated;

create or replace function
  public.admin_feature_directory_overview_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'admin_feature_directory_overview_enabled'
      and value = 'false');
$$;
revoke all on function
  public.admin_feature_directory_overview_enabled()
  from public, anon, authenticated;

create or replace function
  public.profile_shortcuts_export_import_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.profile_shortcuts_manager_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'profile_shortcuts_export_import_enabled'
        and value = 'false');
$$;
revoke all on function
  public.profile_shortcuts_export_import_enabled()
  from public, anon, authenticated;

-- Counted palette search matched these registry
-- features: +1 search hit each, deduped, bounded.
-- Works signed out like the search itself.
create or replace function
  public.record_feature_directory_search_hits(
    p_hits jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_counted integer;
begin
  if not public.admin_feature_directory_overview_enabled()
      or not public.search_feature_directory_enabled()
      or p_hits is null
      or jsonb_typeof(p_hits) <> 'array'
      or jsonb_array_length(p_hits) < 1
      or jsonb_array_length(p_hits) > 1000 then
    return jsonb_build_object('ok', false);
  end if;
  with hits as (
    select distinct h ->> 'section' as section_id,
      trim(h ->> 'feature') as feature_name
    from jsonb_array_elements(p_hits) h
    where public.feature_shortcut_valid(
      h ->> 'section', h ->> 'feature'))
  insert into public.feature_directory_usage (
    section_id, feature_name, search_hits)
  select section_id, feature_name, 1 from hits
  on conflict (section_id, feature_name) do update
    set search_hits =
          public.feature_directory_usage.search_hits + 1,
        updated_at = now();
  get diagnostics v_counted = row_count;
  return jsonb_build_object(
    'ok', v_counted > 0, 'counted', v_counted);
end;
$$;
revoke all on function
  public.record_feature_directory_search_hits(jsonb)
  from public;
grant execute on function
  public.record_feature_directory_search_hits(jsonb)
  to anon, authenticated;

create or replace function
  public.record_feature_directory_search_open(
    p_section text, p_feature text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if not public.admin_feature_directory_overview_enabled()
      or not public.search_feature_directory_enabled()
      or not public.feature_shortcut_valid(
        p_section, p_feature) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.feature_directory_usage (
    section_id, feature_name, search_opens)
  values (p_section, trim(p_feature), 1)
  on conflict (section_id, feature_name) do update
    set search_opens =
          public.feature_directory_usage.search_opens + 1,
        updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_feature_directory_search_open(text, text)
  from public;
grant execute on function
  public.record_feature_directory_search_open(text, text)
  to anon, authenticated;

-- Admin-only overview: pins/opens per feature from the
-- shortcut rows, search hits/opens from the aggregate,
-- rolled up by section. Counts only, no user rows.
create or replace function
  public.admin_feature_directory_overview()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not public.admin_feature_directory_overview_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'admin_feature_directory_overview_views');
  perform public.bump_daily_stat(
    'admin_feature_directory_overview_views');
  return (
    with shortcut_agg as (
      select section_id, feature_name,
        count(*) filter (where is_pinned) as pins,
        count(distinct user_id)
          filter (where is_pinned) as people,
        coalesce(sum(open_count), 0) as opens
      from public.user_feature_shortcuts
      group by section_id, feature_name),
    merged as (
      select coalesce(s.section_id, u.section_id)
          as section_id,
        coalesce(s.feature_name, u.feature_name)
          as feature_name,
        coalesce(s.pins, 0) as pins,
        coalesce(s.people, 0) as people,
        coalesce(s.opens, 0) as opens,
        coalesce(u.search_hits, 0) as search_hits,
        coalesce(u.search_opens, 0) as search_opens
      from shortcut_agg s
      full join public.feature_directory_usage u
        on u.section_id = s.section_id
        and u.feature_name = s.feature_name),
    sections as (
      select section_id,
        sum(pins) as pins, sum(people) as people,
        sum(opens) as opens,
        sum(search_hits) as search_hits,
        sum(search_opens) as search_opens,
        jsonb_agg(jsonb_build_object(
          'feature', feature_name, 'pins', pins,
          'people', people, 'opens', opens,
          'searchHits', search_hits,
          'searchOpens', search_opens)
          order by pins + opens + search_hits
            + search_opens desc, feature_name) as features
      from merged group by section_id)
    select jsonb_build_object(
      'enabled', true,
      'overviewViews', public.lifetime_stat(
        'admin_feature_directory_overview_views'),
      'overviewViewsToday', public.daily_stat(
        'admin_feature_directory_overview_views'),
      'overviewSearches', public.lifetime_stat(
        'search_feature_directory_searches'),
      'overviewPins', coalesce(
        (select sum(pins) from merged), 0),
      'overviewPeople', (select count(distinct user_id)
        from public.user_feature_shortcuts
        where is_pinned),
      'overviewOpens', coalesce(
        (select sum(opens) from merged), 0),
      'overviewSearchHits', coalesce(
        (select sum(search_hits) from merged), 0),
      'overviewSearchOpens', coalesce(
        (select sum(search_opens) from merged), 0),
      'overviewFeaturesTracked',
        (select count(*) from merged),
      'overviewSectionsTracked',
        (select count(*) from sections),
      'sections', coalesce((
        select jsonb_agg(jsonb_build_object(
          'section', section_id, 'pins', pins,
          'people', people, 'opens', opens,
          'searchHits', search_hits,
          'searchOpens', search_opens,
          'features', features)
          order by pins + opens + search_hits
            + search_opens desc, section_id)
        from sections), '[]'::jsonb)));
end;
$$;
revoke all on function
  public.admin_feature_directory_overview()
  from public, anon;
grant execute on function
  public.admin_feature_directory_overview()
  to authenticated;

-- Manager read now also reports the export/import
-- toggle so Profile can show or hide the codes box.
create or replace function
  public.my_profile_shortcuts_manager(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.profile_shortcuts_manager_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'profile_shortcuts_manager_views');
    perform public.bump_daily_stat(
      'profile_shortcuts_manager_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.profile_shortcuts_copy_enabled(),
    'exportImportEnabled',
      public.profile_shortcuts_export_import_enabled(),
    'pinned', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', s.section_id, 'feature', s.feature_name)
        order by s.pin_position nulls last, s.pinned_at,
          s.feature_name)
      from public.user_feature_shortcuts s
      where s.user_id = v_me and s.is_pinned), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'section', r.section_id, 'feature', r.feature_name)
        order by r.last_opened_at desc)
      from (
        select * from public.user_feature_shortcuts s
        where s.user_id = v_me
          and s.last_opened_at is not null
        order by s.last_opened_at desc
        limit 24) r), '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_profile_shortcuts_manager(boolean)
  from public, anon;
grant execute on function
  public.my_profile_shortcuts_manager(boolean)
  to authenticated;

-- Export codes: clipboard-only, clamped to real pins.
create or replace function
  public.record_profile_shortcuts_export(
    p_lines integer, p_features integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pinned integer;
begin
  if v_me is null
      or not public.profile_shortcuts_export_import_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_pinned
    from public.user_feature_shortcuts
    where user_id = v_me and is_pinned;
  if v_pinned < 1
      or p_features is null or p_features < 1
      or p_features > v_pinned
      or p_lines is null or p_lines < 1
      or p_lines > p_features + 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'profile_shortcuts_export_copies');
  perform public.bump_daily_stat(
    'profile_shortcuts_export_copies');
  perform public.bump_lifetime_stat(
    'profile_shortcuts_export_lines', p_lines);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_profile_shortcuts_export(integer, integer)
  from public, anon;
grant execute on function
  public.record_profile_shortcuts_export(integer, integer)
  to authenticated;

-- Import codes: pin each valid code for this person
-- only, in pasted order after their current pins.
-- Duplicates, invalid rows and already-pinned features
-- are skipped and counted, never pinned twice.
create or replace function public.import_profile_shortcuts(
  p_rows jsonb, p_skipped integer default 0)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row record;
  v_next integer;
  v_imported integer := 0;
  v_skipped integer := 0;
  v_valid integer := 0;
begin
  if v_me is null
      or not public.profile_shortcuts_export_import_enabled()
      or p_rows is null
      or jsonb_typeof(p_rows) <> 'array'
      or jsonb_array_length(p_rows) < 1
      or jsonb_array_length(p_rows) > 1000
      or coalesce(p_skipped, 0) < 0
      or coalesce(p_skipped, 0) > 1000 then
    return jsonb_build_object('ok', false);
  end if;
  v_skipped := coalesce(p_skipped, 0);
  perform public.normalise_feature_shortcut_pins(v_me);
  select coalesce(max(pin_position), 0) into v_next
    from public.user_feature_shortcuts
    where user_id = v_me and is_pinned;
  for v_row in
    select * from (
      select distinct on (section_id, feature_name)
        section_id, feature_name, ord
      from (
        select h ->> 'section' as section_id,
          trim(h ->> 'feature') as feature_name,
          h_ord as ord
        from jsonb_array_elements(p_rows)
          with ordinality as t(h, h_ord)) raw
      order by section_id, feature_name, ord) deduped
    order by ord
  loop
    if not public.feature_shortcut_valid(
        v_row.section_id, v_row.feature_name) then
      continue;
    end if;
    v_valid := v_valid + 1;
    if exists (select 1 from public.user_feature_shortcuts
        where user_id = v_me and is_pinned
          and section_id = v_row.section_id
          and feature_name = v_row.feature_name) then
      continue;
    end if;
    v_next := v_next + 1;
    insert into public.user_feature_shortcuts (
      user_id, section_id, feature_name, is_pinned,
      pinned_at, pin_position)
    values (v_me, v_row.section_id, v_row.feature_name,
      true, now(), v_next)
    on conflict (user_id, section_id, feature_name)
    do update set is_pinned = true,
      pinned_at = coalesce(
        public.user_feature_shortcuts.pinned_at, now()),
      pin_position = excluded.pin_position,
      updated_at = now();
    v_imported := v_imported + 1;
  end loop;
  -- Every pasted row not imported (duplicate, invalid
  -- or already pinned) plus client-side skipped lines.
  v_skipped := coalesce(p_skipped, 0)
    + jsonb_array_length(p_rows) - v_imported;
  if v_valid < 1 then
    return jsonb_build_object('ok', false,
      'imported', 0, 'skipped', v_skipped);
  end if;
  perform public.bump_lifetime_stat(
    'profile_shortcuts_imports');
  perform public.bump_daily_stat(
    'profile_shortcuts_imports');
  if v_imported > 0 then
    perform public.bump_lifetime_stat(
      'profile_shortcuts_imported', v_imported);
    perform public.bump_lifetime_stat(
      'home_feature_shortcuts_pins', v_imported);
    perform public.bump_daily_stat(
      'home_feature_shortcuts_pins')
      from generate_series(1, v_imported);
  end if;
  if v_skipped > 0 then
    perform public.bump_lifetime_stat(
      'profile_shortcuts_import_skipped', v_skipped);
  end if;
  return jsonb_build_object('ok', true,
    'imported', v_imported, 'skipped', v_skipped);
end;
$$;
revoke all on function
  public.import_profile_shortcuts(jsonb, integer)
  from public, anon;
grant execute on function
  public.import_profile_shortcuts(jsonb, integer)
  to authenticated;

create or replace function
  public.admin_profile_shortcuts_export_import_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'shortcutsExports', public.lifetime_stat(
      'profile_shortcuts_export_copies'),
    'shortcutsExportsToday', public.daily_stat(
      'profile_shortcuts_export_copies'),
    'shortcutsExportLines', public.lifetime_stat(
      'profile_shortcuts_export_lines'),
    'shortcutsImports', public.lifetime_stat(
      'profile_shortcuts_imports'),
    'shortcutsImportsToday', public.daily_stat(
      'profile_shortcuts_imports'),
    'shortcutsImported', public.lifetime_stat(
      'profile_shortcuts_imported'),
    'shortcutsImportSkipped', public.lifetime_stat(
      'profile_shortcuts_import_skipped'));
end;
$$;
revoke all on function
  public.admin_profile_shortcuts_export_import_stats()
  from public, anon;
grant execute on function
  public.admin_profile_shortcuts_export_import_stats()
  to authenticated;

notify pgrst, 'reload schema';
