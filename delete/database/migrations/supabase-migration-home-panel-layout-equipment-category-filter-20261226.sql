-- Home panel layout customiser (v596 BIG) + Clubs
-- equipment category filter (v596 SMALL).
-- Layout: signed-in people reorder and hide/show their
-- own Home panels from the central registry (live cards,
-- Today, week and month reviews, weekly goals, group
-- plans, pinned feature shortcuts, suggestions, your
-- shortcuts, all pages), reset to the default any time,
-- and the layout is saved on their account so it
-- follows them (own-only RLS + RPC). Admin sets the
-- default order/hidden in site_settings; a person's own
-- layout wins over it. No public aggregate counts.
-- Filter: plain All plus the central categories present
-- in the equipment inventory, composing with the
-- Browse/Mine/Organising/Loans lists and search; only a
-- count of filter uses is recorded, never which
-- category. Lifetime counters only grow. Bounds mirror
-- HOME.panelLayout and CLUBS.equipment.categoryFilter.

insert into public.site_settings (key, value) values
  ('home_panel_layout_enabled', 'true'),
  ('home_panel_layout_default',
   '{"order":["dashboard","today","weeklyReview",'
   || '"weeklyGoals","monthlyReview","groupPlans",'
   || '"featureShortcuts","featureSuggestions",'
   || '"quickAccess","services"],"hidden":[]}'),
  ('clubs_equipment_category_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('home_panel_layout_views', 0),
  ('home_panel_layout_saves', 0),
  ('home_panel_layout_resets', 0),
  ('clubs_equipment_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.home_panel_layouts (
  user_id uuid primary key
    references public.user_profiles (id) on delete cascade,
  layout jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.home_panel_layouts
  enable row level security;
revoke all on public.home_panel_layouts
  from public, anon, authenticated;
grant select on public.home_panel_layouts to authenticated;

-- Own layout only, ever.
drop policy if exists "Home layout own only"
  on public.home_panel_layouts;
create policy "Home layout own only"
  on public.home_panel_layouts
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'home_panel_layouts') then
    execute 'alter publication supabase_realtime '
      || 'add table public.home_panel_layouts';
  end if;
end $$;

create or replace function
  public.home_panel_layout_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'home_panel_layout_enabled'
      and value = 'false');
$$;
revoke all on function public.home_panel_layout_enabled()
  from public, anon, authenticated;

create or replace function
  public.clubs_equipment_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_equipment_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'clubs_equipment_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.clubs_equipment_category_filter_enabled()
  from public, anon, authenticated;

-- Central panel registry, mirrored from
-- HOME.panelLayout.panels.
create or replace function public.home_panel_ids()
returns text[] language sql immutable
set search_path = '' as $$
  select array['dashboard', 'today', 'weeklyReview',
    'weeklyGoals', 'monthlyReview', 'groupPlans',
    'featureShortcuts', 'featureSuggestions',
    'quickAccess', 'services'];
$$;
revoke all on function public.home_panel_ids()
  from public, anon, authenticated;

-- Normalise any stored layout: known panels only, no
-- duplicates, missing panels appended in registry
-- order, hidden kept to known panels. Null or junk in,
-- registry default out.
create or replace function
  public.home_panel_layout_normalize(p_layout jsonb)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_ids text[] := public.home_panel_ids();
  v_order text[] := '{}';
  v_hidden text[] := '{}';
  v_id text;
begin
  if p_layout is not null
      and jsonb_typeof(p_layout) = 'object' then
    if jsonb_typeof(p_layout -> 'order') = 'array' then
      for v_id in
        select value from jsonb_array_elements_text(
          p_layout -> 'order')
      loop
        if v_id = any (v_ids)
            and not (v_id = any (v_order)) then
          v_order := v_order || v_id;
        end if;
      end loop;
    end if;
    if jsonb_typeof(p_layout -> 'hidden') = 'array' then
      for v_id in
        select value from jsonb_array_elements_text(
          p_layout -> 'hidden')
      loop
        if v_id = any (v_ids)
            and not (v_id = any (v_hidden)) then
          v_hidden := v_hidden || v_id;
        end if;
      end loop;
    end if;
  end if;
  foreach v_id in array v_ids loop
    if not (v_id = any (v_order)) then
      v_order := v_order || v_id;
    end if;
  end loop;
  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'hidden', to_jsonb(v_hidden));
end;
$$;
revoke all on function
  public.home_panel_layout_normalize(jsonb)
  from public, anon, authenticated;

-- Admin default layout from site_settings, normalised;
-- unreadable values fall back to the registry order.
create or replace function
  public.home_panel_layout_default()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_value text;
  v_layout jsonb;
begin
  select value into v_value from public.site_settings
    where key = 'home_panel_layout_default';
  begin
    v_layout := v_value::jsonb;
  exception when others then
    v_layout := null;
  end;
  return public.home_panel_layout_normalize(v_layout);
end;
$$;
revoke all on function public.home_panel_layout_default()
  from public, anon, authenticated;

-- My layout: own saved layout (or null) plus the Admin
-- default it overrides. Off returns the default only.
create or replace function public.my_home_panel_layout(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_layout jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_panel_layout_enabled() then
    return jsonb_build_object('enabled', false,
      'layout', null,
      'defaultLayout', public.home_panel_layout_default());
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'home_panel_layout_views');
    perform public.bump_daily_stat(
      'home_panel_layout_views');
  end if;
  select layout into v_layout
    from public.home_panel_layouts where user_id = v_me;
  return jsonb_build_object('enabled', true,
    'layout', case when v_layout is null then null
      else public.home_panel_layout_normalize(v_layout) end,
    'defaultLayout', public.home_panel_layout_default());
end;
$$;
revoke all on function public.my_home_panel_layout(boolean)
  from public, anon;
grant execute on function public.my_home_panel_layout(boolean)
  to authenticated;

-- Save my layout. Strict: order must be every registry
-- panel exactly once, hidden a duplicate-free subset.
create or replace function public.save_home_panel_layout(
  p_layout jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_ids text[] := public.home_panel_ids();
  v_order text[];
  v_hidden text[];
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_panel_layout_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  if p_layout is null
      or jsonb_typeof(p_layout) <> 'object'
      or jsonb_typeof(p_layout -> 'order') <> 'array'
      or jsonb_typeof(p_layout -> 'hidden') <> 'array' then
    return jsonb_build_object('ok', false);
  end if;
  select coalesce(array_agg(value), '{}') into v_order
    from jsonb_array_elements_text(p_layout -> 'order');
  select coalesce(array_agg(value), '{}') into v_hidden
    from jsonb_array_elements_text(p_layout -> 'hidden');
  if cardinality(v_order) <> cardinality(v_ids)
      or exists (select 1 from unnest(v_order) as panel(id)
        where not (panel.id = any (v_ids)))
      or (select count(distinct panel.id)
          from unnest(v_order) as panel(id))
        <> cardinality(v_order)
      or exists (select 1 from unnest(v_hidden) as panel(id)
        where not (panel.id = any (v_ids)))
      or (select count(distinct panel.id)
          from unnest(v_hidden) as panel(id))
        <> cardinality(v_hidden) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.home_panel_layouts (user_id, layout)
  values (v_me, jsonb_build_object(
    'order', to_jsonb(v_order),
    'hidden', to_jsonb(v_hidden)))
  on conflict (user_id) do update
    set layout = excluded.layout, updated_at = now();
  perform public.bump_lifetime_stat(
    'home_panel_layout_saves');
  perform public.bump_daily_stat(
    'home_panel_layout_saves');
  return jsonb_build_object('ok', true,
    'layout', public.home_panel_layout_normalize(p_layout));
end;
$$;
revoke all on function public.save_home_panel_layout(jsonb)
  from public, anon;
grant execute on function public.save_home_panel_layout(jsonb)
  to authenticated;

-- Reset to the Admin default: my saved layout goes.
-- Works even while the customiser is off.
create or replace function public.reset_home_panel_layout()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.home_panel_layouts
    where user_id = v_me;
  perform public.bump_lifetime_stat(
    'home_panel_layout_resets');
  perform public.bump_daily_stat(
    'home_panel_layout_resets');
  return jsonb_build_object('ok', true,
    'defaultLayout', public.home_panel_layout_default());
end;
$$;
revoke all on function public.reset_home_panel_layout()
  from public, anon;
grant execute on function public.reset_home_panel_layout()
  to authenticated;

create or replace function
  public.admin_home_panel_layout_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'panelLayoutViews', public.lifetime_stat(
      'home_panel_layout_views'),
    'panelLayoutViewsToday', public.daily_stat(
      'home_panel_layout_views'),
    'panelLayoutSaves', public.lifetime_stat(
      'home_panel_layout_saves'),
    'panelLayoutSavesToday', public.daily_stat(
      'home_panel_layout_saves'),
    'panelLayoutResets', public.lifetime_stat(
      'home_panel_layout_resets'),
    'panelLayoutResetsToday', public.daily_stat(
      'home_panel_layout_resets'),
    'panelLayoutsNow', (select count(*)
      from public.home_panel_layouts));
end;
$$;
revoke all on function public.admin_home_panel_layout_stats()
  from public, anon;
grant execute on function
  public.admin_home_panel_layout_stats() to authenticated;

-- Count one equipment category filter use; never which
-- category was picked.
create or replace function
  public.record_clubs_equipment_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.clubs_equipment_category_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_equipment_category_filter_uses');
  perform public.bump_daily_stat(
    'clubs_equipment_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_equipment_category_filter()
  from public, anon;
grant execute on function
  public.record_clubs_equipment_category_filter()
  to authenticated;

create or replace function
  public.admin_clubs_equipment_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'equipmentCategoryFilterUses', public.lifetime_stat(
      'clubs_equipment_category_filter_uses'),
    'equipmentCategoryFilterUsesToday', public.daily_stat(
      'clubs_equipment_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_clubs_equipment_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_equipment_category_filter_stats()
  to authenticated;
