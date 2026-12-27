-- Home saved shortcut searches (v645 BIG) +
-- Bus saved stop search direction filter
-- (v645 SMALL).
-- Saved shortcut searches: a signed-in person
-- keeps their own searches only (a keyword plus
-- All sections or one central section id from the
-- site-sections registry, validated by shape here
-- and against the registry on the device); the
-- line naming the registry features and sections
-- that match is worked out on open, nothing about
-- a match is stored and no alerts are sent.
-- Direction filter: plain All plus each central
-- direction present in your own saved stop
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- direction. Lifetime counters only grow. Bounds
-- mirror HOME.savedShortcutSearches and
-- BUS.savedStopSearches.directionFilter.

insert into public.site_settings (key, value) values
  ('home_saved_shortcut_searches_enabled',
    'true'),
  ('bus_saved_stop_searches_direction_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('home_saved_shortcut_searches_added', 0),
  ('home_saved_shortcut_searches_edited', 0),
  ('home_saved_shortcut_searches_deleted', 0),
  ('home_saved_shortcut_searches_views', 0),
  ('home_saved_shortcut_search_direction_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.home_saved_shortcut_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  section_scope text not null default 'all'
    check (section_scope ~ '^[a-z0-9_-]{1,40}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  home_saved_shortcut_searches_user_idx
  on public.home_saved_shortcut_searches
  (user_id, created_at desc);

alter table public.home_saved_shortcut_searches
  enable row level security;
revoke all on public.home_saved_shortcut_searches
  from public, anon;
revoke all on public.home_saved_shortcut_searches
  from authenticated;
grant select on public.home_saved_shortcut_searches
  to authenticated;
drop policy if exists "Own home saved shortcut searches only"
  on public.home_saved_shortcut_searches;
create policy "Own home saved shortcut searches only"
  on public.home_saved_shortcut_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'home_saved_shortcut_searches') then
    alter publication supabase_realtime
      add table public.home_saved_shortcut_searches;
  end if;
end $$;

create or replace function
  public.home_saved_shortcut_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'home_saved_shortcut_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.home_saved_shortcut_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_home_saved_shortcut_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.home_saved_shortcut_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'home_saved_shortcut_searches_views');
    perform public.bump_daily_stat(
      'home_saved_shortcut_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'sectionScope', s.section_scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.home_saved_shortcut_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_home_saved_shortcut_searches(boolean)
  from public, anon;
grant execute on function
  public.my_home_saved_shortcut_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_home_saved_shortcut_search(
    p_id uuid,
    p_keyword text,
    p_section_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_scope text := btrim(coalesce(p_section_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.home_saved_shortcut_searches_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_scope !~ '^[a-z0-9_-]{1,40}$' then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.home_saved_shortcut_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.home_saved_shortcut_searches (
      user_id, keyword, section_scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'home_saved_shortcut_searches_added');
    perform public.bump_daily_stat(
      'home_saved_shortcut_searches_added');
  else
    update public.home_saved_shortcut_searches
    set keyword = v_keyword,
        section_scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'home_saved_shortcut_searches_edited');
    perform public.bump_daily_stat(
      'home_saved_shortcut_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_home_saved_shortcut_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_home_saved_shortcut_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_home_saved_shortcut_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.home_saved_shortcut_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'home_saved_shortcut_searches_deleted');
  perform public.bump_daily_stat(
    'home_saved_shortcut_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_home_saved_shortcut_search(uuid)
  from public, anon;
grant execute on function
  public.delete_home_saved_shortcut_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_home_saved_shortcut_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeSavedShortcutSearchesNow', (select count(*)
      from public.home_saved_shortcut_searches),
    'homeSavedShortcutSearchPeopleNow',
      (select count(distinct user_id)
        from public.home_saved_shortcut_searches),
    'homeSavedShortcutSearchesAdded',
      public.lifetime_stat(
        'home_saved_shortcut_searches_added'),
    'homeSavedShortcutSearchesAddedToday',
      public.daily_stat(
        'home_saved_shortcut_searches_added'),
    'homeSavedShortcutSearchesEdited',
      public.lifetime_stat(
        'home_saved_shortcut_searches_edited'),
    'homeSavedShortcutSearchesDeleted',
      public.lifetime_stat(
        'home_saved_shortcut_searches_deleted'),
    'homeSavedShortcutSearchViews',
      public.lifetime_stat(
        'home_saved_shortcut_searches_views'),
    'homeSavedShortcutSearchViewsToday',
      public.daily_stat(
        'home_saved_shortcut_searches_views'));
end;
$$;
revoke all on function
  public.admin_home_saved_shortcut_search_stats()
  from public, anon;
grant execute on function
  public.admin_home_saved_shortcut_search_stats()
  to authenticated;

-- Bus saved stop searches read gains the
-- direction filter toggle state (v645 SMALL);
-- otherwise the v644 read is unchanged.
create or replace function
  public.bus_saved_stop_search_direction_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_saved_stop_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'bus_saved_stop_searches_direction_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.bus_saved_stop_search_direction_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_bus_saved_stop_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.bus_saved_stop_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'bus_saved_stop_searches_views');
    perform public.bump_daily_stat(
      'bus_saved_stop_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'directionFilterEnabled', public
      .bus_saved_stop_search_direction_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'direction', s.direction,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.bus_saved_stop_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_saved_stop_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_saved_stop_searches(boolean)
  to authenticated;

-- Count a direction-filter use; never which
-- direction.
create or replace function
  public.record_bus_saved_stop_search_direction_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .bus_saved_stop_search_direction_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_stop_search_direction_filter_uses');
  perform public.bump_daily_stat(
    'bus_saved_stop_search_direction_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_saved_stop_search_direction_filter()
  from public, anon;
grant execute on function
  public.record_bus_saved_stop_search_direction_filter()
  to authenticated;

create or replace function
  public.admin_bus_saved_stop_search_direction_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedStopSearchDirectionFilterUses',
      public.lifetime_stat(
        'bus_saved_stop_search_direction_filter_uses'),
    'busSavedStopSearchDirectionFilterUsesToday',
      public.daily_stat(
        'bus_saved_stop_search_direction_filter_uses'));
end;
$$;
revoke all on function
  public.admin_bus_saved_stop_search_direction_filter_stats()
  from public, anon;
grant execute on function
  public.admin_bus_saved_stop_search_direction_filter_stats()
  to authenticated;
