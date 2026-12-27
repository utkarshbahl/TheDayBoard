-- Profile feature shortcuts manager (v568 BIG) +
-- Profile copy my shortcuts (v568 SMALL). Each signed-in
-- person manages their own pinned features on Profile:
-- reorder up/down (Home follows the same order), unpin,
-- add from a directory search, recently opened list.
-- Own rows only (existing RLS own-select, writes
-- RPC-only). Copy my shortcuts is clipboard-only pinned
-- + recent lines, counts clamped to real rows, never
-- the text. Only counts of views, reorders, searches
-- and copies are recorded for Admin, never which
-- features or search text, and no counts are public.
-- Lifetime counters only ever grow. Labels mirror
-- PROFILE.shortcutsManager in config.js.

insert into public.site_settings (key, value) values
  ('profile_shortcuts_manager_enabled', 'true'),
  ('profile_shortcuts_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('profile_shortcuts_manager_views', 0),
  ('profile_shortcuts_manager_moves', 0),
  ('profile_shortcuts_manager_searches', 0),
  ('profile_shortcuts_copy_copies', 0),
  ('profile_shortcuts_copy_lines', 0)
on conflict (stat_key) do nothing;

alter table public.user_feature_shortcuts
  add column if not exists pin_position integer;

create or replace function
  public.profile_shortcuts_manager_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_feature_shortcuts_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'profile_shortcuts_manager_enabled'
        and value = 'false');
$$;
revoke all on function
  public.profile_shortcuts_manager_enabled()
  from public, anon, authenticated;

create or replace function
  public.profile_shortcuts_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.profile_shortcuts_manager_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'profile_shortcuts_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.profile_shortcuts_copy_enabled()
  from public, anon, authenticated;

-- Normalise one person's pin order to 1..n in the order
-- they currently show (position, then pinned time).
create or replace function
  public.normalise_feature_shortcut_pins(p_user uuid)
returns void language sql security definer
set search_path = '' as $$
  update public.user_feature_shortcuts s
  set pin_position = ranked.pos
  from (
    select section_id, feature_name,
      row_number() over (
        order by pin_position nulls last, pinned_at,
          feature_name) as pos
    from public.user_feature_shortcuts
    where user_id = p_user and is_pinned) ranked
  where s.user_id = p_user and s.is_pinned
    and s.section_id = ranked.section_id
    and s.feature_name = ranked.feature_name;
$$;
revoke all on function
  public.normalise_feature_shortcut_pins(uuid)
  from public, anon, authenticated;

-- Home read now follows the managed order.
create or replace function public.my_feature_shortcuts(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_feature_shortcuts_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'home_feature_shortcuts_views');
    perform public.bump_daily_stat(
      'home_feature_shortcuts_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.home_shortcuts_copy_enabled(),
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
revoke all on function public.my_feature_shortcuts(boolean)
  from public, anon;
grant execute on function public.my_feature_shortcuts(boolean)
  to authenticated;

-- Pinning appends to the end of the order; unpinning
-- clears the position and always works while off.
create or replace function public.set_feature_shortcut_pin(
  p_section text, p_feature text, p_pinned boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
  v_next integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_pinned is null
      or not public.feature_shortcut_valid(p_section, p_feature)
      or (p_pinned
        and not public.home_feature_shortcuts_enabled()) then
    return jsonb_build_object('ok', false);
  end if;
  select s.is_pinned into v_was
    from public.user_feature_shortcuts s
    where s.user_id = v_me and s.section_id = p_section
      and s.feature_name = trim(p_feature);
  if p_pinned and coalesce(v_was, false) = false then
    perform public.normalise_feature_shortcut_pins(v_me);
    select coalesce(max(pin_position), 0) + 1 into v_next
      from public.user_feature_shortcuts
      where user_id = v_me and is_pinned;
  end if;
  insert into public.user_feature_shortcuts (
    user_id, section_id, feature_name, is_pinned, pinned_at,
    pin_position)
  values (v_me, p_section, trim(p_feature), p_pinned,
    case when p_pinned then now() end,
    case when p_pinned then v_next end)
  on conflict (user_id, section_id, feature_name) do update
    set is_pinned = excluded.is_pinned,
        pinned_at = case when excluded.is_pinned
          then coalesce(
            public.user_feature_shortcuts.pinned_at, now())
          else null end,
        pin_position = case when excluded.is_pinned
          then coalesce(
            public.user_feature_shortcuts.pin_position,
            excluded.pin_position)
          else null end,
        updated_at = now();
  if p_pinned and coalesce(v_was, false) = false then
    perform public.bump_lifetime_stat(
      'home_feature_shortcuts_pins');
    perform public.bump_daily_stat(
      'home_feature_shortcuts_pins');
  elsif not p_pinned and coalesce(v_was, false) then
    perform public.bump_lifetime_stat(
      'home_feature_shortcuts_unpins');
    perform public.normalise_feature_shortcut_pins(v_me);
  end if;
  return jsonb_build_object('ok', true, 'pinned', p_pinned);
end;
$$;
revoke all on function
  public.set_feature_shortcut_pin(text, text, boolean)
  from public, anon;
grant execute on function
  public.set_feature_shortcut_pin(text, text, boolean)
  to authenticated;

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

-- Swap a pin with its neighbour in the chosen direction.
create or replace function public.move_feature_shortcut_pin(
  p_section text, p_feature text, p_direction integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pos integer;
  v_other_section text;
  v_other_feature text;
begin
  if v_me is null
      or not public.profile_shortcuts_manager_enabled()
      or p_direction not in (-1, 1)
      or not public.feature_shortcut_valid(p_section, p_feature) then
    return jsonb_build_object('ok', false);
  end if;
  perform public.normalise_feature_shortcut_pins(v_me);
  select pin_position into v_pos
    from public.user_feature_shortcuts
    where user_id = v_me and is_pinned
      and section_id = p_section
      and feature_name = trim(p_feature);
  if v_pos is null then
    return jsonb_build_object('ok', false);
  end if;
  select section_id, feature_name
    into v_other_section, v_other_feature
    from public.user_feature_shortcuts
    where user_id = v_me and is_pinned
      and pin_position = v_pos + p_direction;
  if v_other_section is null then
    return jsonb_build_object('ok', false);
  end if;
  update public.user_feature_shortcuts
    set pin_position = v_pos + p_direction, updated_at = now()
    where user_id = v_me and section_id = p_section
      and feature_name = trim(p_feature);
  update public.user_feature_shortcuts
    set pin_position = v_pos, updated_at = now()
    where user_id = v_me and section_id = v_other_section
      and feature_name = v_other_feature;
  perform public.bump_lifetime_stat(
    'profile_shortcuts_manager_moves');
  perform public.bump_daily_stat(
    'profile_shortcuts_manager_moves');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.move_feature_shortcut_pin(text, text, integer)
  from public, anon;
grant execute on function
  public.move_feature_shortcut_pin(text, text, integer)
  to authenticated;

create or replace function
  public.record_profile_shortcuts_search()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null
      or not public.profile_shortcuts_manager_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'profile_shortcuts_manager_searches');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.record_profile_shortcuts_search()
  from public, anon;
grant execute on function public.record_profile_shortcuts_search()
  to authenticated;

create or replace function
  public.admin_profile_shortcuts_manager_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'shortcutsManagerViews', public.lifetime_stat(
      'profile_shortcuts_manager_views'),
    'shortcutsManagerViewsToday', public.daily_stat(
      'profile_shortcuts_manager_views'),
    'shortcutsManagerMoves', public.lifetime_stat(
      'profile_shortcuts_manager_moves'),
    'shortcutsManagerMovesToday', public.daily_stat(
      'profile_shortcuts_manager_moves'),
    'shortcutsManagerSearches', public.lifetime_stat(
      'profile_shortcuts_manager_searches'));
end;
$$;
revoke all on function
  public.admin_profile_shortcuts_manager_stats()
  from public, anon;
grant execute on function
  public.admin_profile_shortcuts_manager_stats()
  to authenticated;

-- Copy my shortcuts: clipboard-only, clamped to real
-- pinned + recent rows (recent shown is capped client
-- side by the central recentLimit, well under this).
create or replace function public.record_profile_shortcuts_copy(
  p_lines integer, p_features integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_rows integer;
begin
  if v_me is null
      or not public.profile_shortcuts_copy_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_rows
    from public.user_feature_shortcuts
    where user_id = v_me
      and (is_pinned or last_opened_at is not null);
  if v_rows < 1
      or p_features is null or p_features < 1
      or p_features > v_rows
      or p_lines is null or p_lines < 1
      or p_lines > p_features + 3 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'profile_shortcuts_copy_copies');
  perform public.bump_daily_stat('profile_shortcuts_copy_copies');
  perform public.bump_lifetime_stat(
    'profile_shortcuts_copy_lines', p_lines);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_profile_shortcuts_copy(integer, integer)
  from public, anon;
grant execute on function
  public.record_profile_shortcuts_copy(integer, integer)
  to authenticated;

create or replace function
  public.admin_profile_shortcuts_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'shortcutsManagerCopies', public.lifetime_stat(
      'profile_shortcuts_copy_copies'),
    'shortcutsManagerCopiesToday', public.daily_stat(
      'profile_shortcuts_copy_copies'),
    'shortcutsManagerCopyLines', public.lifetime_stat(
      'profile_shortcuts_copy_lines'));
end;
$$;
revoke all on function public.admin_profile_shortcuts_copy_stats()
  from public, anon;
grant execute on function public.admin_profile_shortcuts_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
