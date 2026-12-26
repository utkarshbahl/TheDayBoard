-- Home feature shortcuts (v567 BIG) + Home copy
-- shortcuts (v567 SMALL). Each signed-in person pins
-- features from the About directory and sees pinned plus
-- recently opened features on Home; opening a feature
-- from About, search or Home updates their recents. Own
-- rows only (RLS own-select, writes RPC-only), feature
-- and section names come from the central registry on
-- the client and are bounded here. Copy shortcuts is
-- clipboard-only pinned lines, counts clamped to real
-- pins, never the text. Only counts of views, pins,
-- unpins, opens and copies are recorded for Admin,
-- never which features, and no counts are public.
-- Lifetime counters only ever grow. Labels mirror
-- HOME.featureShortcuts in config.js.

insert into public.site_settings (key, value) values
  ('home_feature_shortcuts_enabled', 'true'),
  ('home_shortcuts_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('home_feature_shortcuts_views', 0),
  ('home_feature_shortcuts_pins', 0),
  ('home_feature_shortcuts_unpins', 0),
  ('home_feature_shortcuts_opens', 0),
  ('home_shortcuts_copy_copies', 0),
  ('home_shortcuts_copy_lines', 0)
on conflict (stat_key) do nothing;

create table if not exists public.user_feature_shortcuts (
  user_id uuid not null references auth.users (id)
    on delete cascade,
  section_id text not null
    check (section_id ~ '^[a-z][a-z-]{0,39}$'),
  feature_name text not null
    check (char_length(feature_name) between 1 and 80),
  is_pinned boolean not null default false,
  pinned_at timestamptz,
  last_opened_at timestamptz,
  open_count integer not null default 0
    check (open_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, section_id, feature_name)
);
alter table public.user_feature_shortcuts
  enable row level security;
revoke all on public.user_feature_shortcuts
  from public, anon, authenticated;
grant select on public.user_feature_shortcuts to authenticated;
drop policy if exists "Own feature shortcuts only"
  on public.user_feature_shortcuts;
create policy "Own feature shortcuts only"
  on public.user_feature_shortcuts
  for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function
  public.home_feature_shortcuts_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'home_feature_shortcuts_enabled'
      and value = 'false');
$$;
revoke all on function
  public.home_feature_shortcuts_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_shortcuts_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_feature_shortcuts_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'home_shortcuts_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.home_shortcuts_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.feature_shortcut_valid(p_section text, p_feature text)
returns boolean language sql immutable
set search_path = '' as $$
  select p_section is not null
    and p_section ~ '^[a-z][a-z-]{0,39}$'
    and p_feature is not null
    and char_length(trim(p_feature)) between 1 and 80;
$$;
revoke all on function
  public.feature_shortcut_valid(text, text)
  from public, anon, authenticated;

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
        order by s.pinned_at, s.feature_name)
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

-- Pinning needs the feature on; unpinning always works
-- so a pin can be undone while off. Saved pins stay.
create or replace function public.set_feature_shortcut_pin(
  p_section text, p_feature text, p_pinned boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_was boolean;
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
  insert into public.user_feature_shortcuts (
    user_id, section_id, feature_name, is_pinned, pinned_at)
  values (v_me, p_section, trim(p_feature), p_pinned,
    case when p_pinned then now() end)
  on conflict (user_id, section_id, feature_name) do update
    set is_pinned = excluded.is_pinned,
        pinned_at = case when excluded.is_pinned
          then coalesce(
            public.user_feature_shortcuts.pinned_at, now())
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
  public.record_feature_shortcut_open(
    p_section text, p_feature text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.home_feature_shortcuts_enabled()
      or not public.feature_shortcut_valid(p_section, p_feature) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.user_feature_shortcuts (
    user_id, section_id, feature_name, last_opened_at,
    open_count)
  values (v_me, p_section, trim(p_feature), now(), 1)
  on conflict (user_id, section_id, feature_name) do update
    set last_opened_at = now(),
        open_count =
          public.user_feature_shortcuts.open_count + 1,
        updated_at = now();
  perform public.bump_lifetime_stat(
    'home_feature_shortcuts_opens');
  perform public.bump_daily_stat(
    'home_feature_shortcuts_opens');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_feature_shortcut_open(text, text)
  from public, anon;
grant execute on function
  public.record_feature_shortcut_open(text, text)
  to authenticated;

create or replace function
  public.admin_feature_shortcuts_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'shortcutsViews', public.lifetime_stat(
      'home_feature_shortcuts_views'),
    'shortcutsViewsToday', public.daily_stat(
      'home_feature_shortcuts_views'),
    'shortcutsPinnedNow', (select count(*)
      from public.user_feature_shortcuts where is_pinned),
    'shortcutsPeopleNow', (select count(distinct user_id)
      from public.user_feature_shortcuts where is_pinned),
    'shortcutsPins', public.lifetime_stat(
      'home_feature_shortcuts_pins'),
    'shortcutsUnpins', public.lifetime_stat(
      'home_feature_shortcuts_unpins'),
    'shortcutsOpens', public.lifetime_stat(
      'home_feature_shortcuts_opens'));
end;
$$;
revoke all on function public.admin_feature_shortcuts_stats()
  from public, anon;
grant execute on function public.admin_feature_shortcuts_stats()
  to authenticated;

-- Copy shortcuts: clipboard-only, clamped to real pins.
create or replace function public.record_home_shortcuts_copy(
  p_lines integer, p_features integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_pinned integer;
begin
  if v_me is null
      or not public.home_shortcuts_copy_enabled() then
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
    'home_shortcuts_copy_copies');
  perform public.bump_daily_stat('home_shortcuts_copy_copies');
  perform public.bump_lifetime_stat(
    'home_shortcuts_copy_lines', p_lines);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_home_shortcuts_copy(integer, integer)
  from public, anon;
grant execute on function
  public.record_home_shortcuts_copy(integer, integer)
  to authenticated;

create or replace function
  public.admin_home_shortcuts_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'shortcutsCopies', public.lifetime_stat(
      'home_shortcuts_copy_copies'),
    'shortcutsCopiesToday', public.daily_stat(
      'home_shortcuts_copy_copies'),
    'shortcutsCopyLines', public.lifetime_stat(
      'home_shortcuts_copy_lines'));
end;
$$;
revoke all on function public.admin_home_shortcuts_copy_stats()
  from public, anon;
grant execute on function
  public.admin_home_shortcuts_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
