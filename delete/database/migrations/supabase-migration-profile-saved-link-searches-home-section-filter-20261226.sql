-- Profile saved link searches (v646 BIG) +
-- Home saved shortcut search section filter
-- (v646 SMALL).
-- Saved link searches: a signed-in person keeps
-- their own searches only (a keyword plus All
-- categories or one central category) and their
-- own saved links vault (title, validated
-- http/https link, central category); the line
-- naming their own portfolio project links and
-- vault links that match is worked out on open,
-- nothing about a match is stored and no alerts
-- are sent.
-- Section filter: plain All plus each central
-- section present in your own saved shortcut
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- section. Lifetime counters only grow. Bounds
-- mirror PROFILE.savedLinkSearches and
-- HOME.savedShortcutSearches.sectionFilter.

insert into public.site_settings (key, value) values
  ('profile_saved_link_searches_enabled', 'true'),
  ('home_saved_shortcut_searches_section_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('profile_saved_link_searches_added', 0),
  ('profile_saved_link_searches_edited', 0),
  ('profile_saved_link_searches_deleted', 0),
  ('profile_saved_links_added', 0),
  ('profile_saved_links_edited', 0),
  ('profile_saved_links_deleted', 0),
  ('profile_saved_link_searches_views', 0),
  ('home_saved_shortcut_search_section_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.profile_saved_link_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default 'all'
    check (category in ('all', 'portfolio', 'coding',
      'social', 'study', 'work', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  profile_saved_link_searches_user_idx
  on public.profile_saved_link_searches
  (user_id, created_at desc);

create table if not exists public.profile_saved_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 90),
  url text not null
    check (char_length(url) <= 300
      and url ~* '^https?://[^[:space:]]+$'),
  category text not null default 'other'
    check (category in ('portfolio', 'coding',
      'social', 'study', 'work', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists profile_saved_links_user_idx
  on public.profile_saved_links
  (user_id, created_at desc);

alter table public.profile_saved_link_searches
  enable row level security;
revoke all on public.profile_saved_link_searches
  from public, anon;
revoke all on public.profile_saved_link_searches
  from authenticated;
grant select on public.profile_saved_link_searches
  to authenticated;
drop policy if exists "Own profile saved link searches only"
  on public.profile_saved_link_searches;
create policy "Own profile saved link searches only"
  on public.profile_saved_link_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.profile_saved_links
  enable row level security;
revoke all on public.profile_saved_links
  from public, anon;
revoke all on public.profile_saved_links
  from authenticated;
grant select on public.profile_saved_links
  to authenticated;
drop policy if exists "Own profile saved links only"
  on public.profile_saved_links;
create policy "Own profile saved links only"
  on public.profile_saved_links
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'profile_saved_link_searches',
      'profile_saved_links'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function
  public.profile_saved_link_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'profile_saved_link_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.profile_saved_link_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches, vault links and portfolio
-- project links always (so deleting works while
-- off).
create or replace function
  public.my_profile_saved_link_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.profile_saved_link_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'profile_saved_link_searches_views');
    perform public.bump_daily_stat(
      'profile_saved_link_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.profile_saved_link_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'url', l.url,
          'category', l.category,
          'createdAt', l.created_at)
        order by l.created_at desc, l.title)
      from public.profile_saved_links l
      where l.user_id = v_me),
      '[]'::jsonb),
    'portfolioLinks', coalesce((
      select jsonb_agg(jsonb_build_object(
          'title', pr.title,
          'url', pr.link,
          'category', 'portfolio')
        order by pr.title)
      from public.profile_portfolio_projects pr
      where pr.user_id = v_me and pr.link <> ''),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_profile_saved_link_searches(boolean)
  from public, anon;
grant execute on function
  public.my_profile_saved_link_searches(boolean)
  to authenticated;

create or replace function
  public.save_profile_saved_link_search(
    p_id uuid,
    p_keyword text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.profile_saved_link_searches_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_category not in ('all', 'portfolio',
        'coding', 'social', 'study', 'work', 'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.profile_saved_link_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.profile_saved_link_searches (
      user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'profile_saved_link_searches_added');
    perform public.bump_daily_stat(
      'profile_saved_link_searches_added');
  else
    update public.profile_saved_link_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'profile_saved_link_searches_edited');
    perform public.bump_daily_stat(
      'profile_saved_link_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_profile_saved_link_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_profile_saved_link_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_profile_saved_link_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.profile_saved_link_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'profile_saved_link_searches_deleted');
  perform public.bump_daily_stat(
    'profile_saved_link_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_profile_saved_link_search(uuid)
  from public, anon;
grant execute on function
  public.delete_profile_saved_link_search(uuid)
  to authenticated;

create or replace function
  public.save_profile_saved_link(
    p_id uuid,
    p_title text,
    p_url text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_url text := btrim(coalesce(p_url, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.profile_saved_link_searches_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_title) < 1
      or char_length(v_title) > 90
      or char_length(v_url) > 300
      or v_url !~* '^https?://[^[:space:]]+$'
      or v_category not in ('portfolio', 'coding',
        'social', 'study', 'work', 'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.profile_saved_links
        where user_id = v_me) >= 200 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.profile_saved_links (
      user_id, title, url, category)
    values (v_me, v_title, v_url, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'profile_saved_links_added');
    perform public.bump_daily_stat(
      'profile_saved_links_added');
  else
    update public.profile_saved_links
    set title = v_title,
        url = v_url,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved links only';
    end if;
    perform public.bump_lifetime_stat(
      'profile_saved_links_edited');
    perform public.bump_daily_stat(
      'profile_saved_links_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_profile_saved_link(uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_profile_saved_link(uuid, text, text, text)
  to authenticated;

create or replace function
  public.delete_profile_saved_link(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.profile_saved_links
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved links only';
  end if;
  perform public.bump_lifetime_stat(
    'profile_saved_links_deleted');
  perform public.bump_daily_stat(
    'profile_saved_links_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_profile_saved_link(uuid)
  from public, anon;
grant execute on function
  public.delete_profile_saved_link(uuid)
  to authenticated;

-- Count-only stats; never any search or link detail.
create or replace function
  public.admin_profile_saved_link_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'profileSavedLinkSearchesNow', (select count(*)
      from public.profile_saved_link_searches),
    'profileSavedLinkSearchPeopleNow',
      (select count(distinct user_id)
        from public.profile_saved_link_searches),
    'profileSavedLinkSearchesAdded',
      public.lifetime_stat(
        'profile_saved_link_searches_added'),
    'profileSavedLinkSearchesAddedToday',
      public.daily_stat(
        'profile_saved_link_searches_added'),
    'profileSavedLinkSearchesEdited',
      public.lifetime_stat(
        'profile_saved_link_searches_edited'),
    'profileSavedLinkSearchesDeleted',
      public.lifetime_stat(
        'profile_saved_link_searches_deleted'),
    'profileSavedLinksNow', (select count(*)
      from public.profile_saved_links),
    'profileSavedLinksAdded',
      public.lifetime_stat('profile_saved_links_added'),
    'profileSavedLinksEdited',
      public.lifetime_stat('profile_saved_links_edited'),
    'profileSavedLinksDeleted',
      public.lifetime_stat('profile_saved_links_deleted'),
    'profileSavedLinkSearchViews',
      public.lifetime_stat(
        'profile_saved_link_searches_views'),
    'profileSavedLinkSearchViewsToday',
      public.daily_stat(
        'profile_saved_link_searches_views'));
end;
$$;
revoke all on function
  public.admin_profile_saved_link_search_stats()
  from public, anon;
grant execute on function
  public.admin_profile_saved_link_search_stats()
  to authenticated;

-- Home saved shortcut searches read gains the
-- section filter toggle state (v646 SMALL);
-- otherwise the v645 read is unchanged.
create or replace function
  public.home_saved_shortcut_search_section_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.home_saved_shortcut_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'home_saved_shortcut_searches_section_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.home_saved_shortcut_search_section_filter_enabled()
  from public, anon, authenticated;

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
    'sectionFilterEnabled', public
      .home_saved_shortcut_search_section_filter_enabled(),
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

-- Count a section-filter use; never which section.
create or replace function
  public.record_home_saved_shortcut_search_section_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .home_saved_shortcut_search_section_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'home_saved_shortcut_search_section_filter_uses');
  perform public.bump_daily_stat(
    'home_saved_shortcut_search_section_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_home_saved_shortcut_search_section_filter()
  from public, anon;
grant execute on function
  public.record_home_saved_shortcut_search_section_filter()
  to authenticated;

create or replace function
  public.admin_home_saved_shortcut_search_section_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeSavedShortcutSearchSectionFilterUses',
      public.lifetime_stat(
        'home_saved_shortcut_search_section_filter_uses'),
    'homeSavedShortcutSearchSectionFilterUsesToday',
      public.daily_stat(
        'home_saved_shortcut_search_section_filter_uses'));
end;
$$;
revoke all on function
  public.admin_home_saved_shortcut_search_section_filter_stats()
  from public, anon;
grant execute on function
  public.admin_home_saved_shortcut_search_section_filter_stats()
  to authenticated;
