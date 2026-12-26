-- Dates saved date searches (v641 BIG) +
-- Placements saved company search status filter
-- (v641 SMALL).
-- Saved date searches: a signed-in person keeps
-- their own searches only (a keyword plus an
-- optional central type -- official types plus
-- own planner types); the line naming official
-- dates and their own dates that match is worked
-- out on open from those dates, nothing about a
-- match is stored and no reminders are sent.
-- Status filter: plain All plus each central
-- status present in your own saved company
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- status. Lifetime counters only grow. Bounds
-- mirror DATES.savedSearches (with
-- ACADEMIC_DATES.typeLabels and
-- DATES.planner.types) and
-- PLACEMENTS.savedCompanySearches.statusFilter.

insert into public.site_settings (key, value) values
  ('dates_saved_searches_enabled', 'true'),
  ('placements_saved_company_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('dates_saved_searches_added', 0),
  ('dates_saved_searches_edited', 0),
  ('dates_saved_searches_deleted', 0),
  ('dates_saved_searches_views', 0),
  ('placement_saved_company_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.dates_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  date_type text not null default ''
    check (date_type in ('', 'break', 'holiday',
      'exam', 'registration', 'academic',
      'assignment', 'class', 'personal', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  dates_saved_searches_user_idx
  on public.dates_saved_searches
  (user_id, created_at desc);

alter table public.dates_saved_searches
  enable row level security;
revoke all on public.dates_saved_searches
  from public, anon;
revoke all on public.dates_saved_searches
  from authenticated;
grant select on public.dates_saved_searches
  to authenticated;
drop policy if exists "Own dates saved searches only"
  on public.dates_saved_searches;
create policy "Own dates saved searches only"
  on public.dates_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'dates_saved_searches') then
    alter publication supabase_realtime
      add table public.dates_saved_searches;
  end if;
end $$;

create or replace function
  public.dates_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.dates_saved_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_dates_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.dates_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'dates_saved_searches_views');
    perform public.bump_daily_stat(
      'dates_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'type', s.date_type,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.dates_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_dates_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_dates_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_dates_saved_search(
    p_id uuid,
    p_keyword text,
    p_type text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_type text := btrim(coalesce(p_type, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.dates_saved_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_type not in ('', 'break', 'holiday',
        'exam', 'registration', 'academic',
        'assignment', 'class', 'personal',
        'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.dates_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.dates_saved_searches (
      user_id, keyword, date_type)
    values (v_me, v_keyword, v_type)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'dates_saved_searches_added');
    perform public.bump_daily_stat(
      'dates_saved_searches_added');
  else
    update public.dates_saved_searches
    set keyword = v_keyword,
        date_type = v_type,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'dates_saved_searches_edited');
    perform public.bump_daily_stat(
      'dates_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_dates_saved_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_dates_saved_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_dates_saved_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.dates_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_searches_deleted');
  perform public.bump_daily_stat(
    'dates_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_dates_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_dates_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_dates_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedSearchesNow', (select count(*)
      from public.dates_saved_searches),
    'datesSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.dates_saved_searches),
    'datesSavedSearchesAdded',
      public.lifetime_stat(
        'dates_saved_searches_added'),
    'datesSavedSearchesAddedToday',
      public.daily_stat(
        'dates_saved_searches_added'),
    'datesSavedSearchesEdited',
      public.lifetime_stat(
        'dates_saved_searches_edited'),
    'datesSavedSearchesDeleted',
      public.lifetime_stat(
        'dates_saved_searches_deleted'),
    'datesSavedSearchViews',
      public.lifetime_stat(
        'dates_saved_searches_views'),
    'datesSavedSearchViewsToday',
      public.daily_stat(
        'dates_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_dates_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_dates_saved_search_stats()
  to authenticated;

-- Placements saved company searches read gains
-- the status filter toggle state (v641 SMALL);
-- otherwise the v640 read is unchanged.
create or replace function
  public.placement_saved_company_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_saved_company_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_company_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placement_saved_company_search_status_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_placement_saved_company_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placements_saved_company_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'placement_saved_company_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_company_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'statusFilterEnabled', public
      .placement_saved_company_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_company_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_company_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_company_searches(boolean)
  to authenticated;

-- Count a status-filter use; never which status.
create or replace function
  public.record_placement_saved_company_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placement_saved_company_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_company_search_status_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_company_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_saved_company_search_status_filter()
  from public, anon;
grant execute on function
  public.record_placement_saved_company_search_status_filter()
  to authenticated;

create or replace function
  public.admin_placement_saved_company_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedCompanySearchStatusFilterUses',
      public.lifetime_stat(
        'placement_saved_company_search_status_filter_uses'),
    'placementSavedCompanySearchStatusFilterUsesToday',
      public.daily_stat(
        'placement_saved_company_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_placement_saved_company_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_company_search_status_filter_stats()
  to authenticated;
