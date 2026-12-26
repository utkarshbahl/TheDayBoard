-- Lost & Found saved vault searches
-- (v729 BIG) + Placements saved diary
-- search stage filter (v729 SMALL).
-- Saved vault searches: a signed-in
-- person keeps their own searches
-- only (a keyword plus an optional
-- central status); the line naming
-- only their own vault items (name,
-- category and status only; keyword
-- matches name, category, usual place
-- or status, and note and photo are
-- never matched or in the payload) is
-- worked out on open on the server
-- for the owner only. No aggregate
-- counts, nothing about a match is
-- stored and no alerts are sent.
-- Stage filter: plain All plus each
-- stage present in your own saved
-- diary searches (any-stage only
-- under All), central order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which stage. Lifetime
-- counters only grow. Bounds mirror
-- LOST_FOUND.vault.savedSearches,
-- LOST_FOUND.vault.statusLabels and
-- PLACEMENTS.savedDiarySearches
-- .stageFilter.

insert into public.site_settings (key, value) values
  ('lost_found_saved_vault_searches_enabled',
    'true'),
  ('placements_saved_diary_searches_stage_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('lost_found_saved_vault_searches_added', 0),
  ('lost_found_saved_vault_searches_edited', 0),
  ('lost_found_saved_vault_searches_deleted', 0),
  ('lost_found_saved_vault_searches_views', 0),
  ('placement_saved_diary_search_stage_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.lost_found_saved_vault_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'with_me',
      'lost')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  lost_found_saved_vault_searches_user_idx
  on public.lost_found_saved_vault_searches
  (user_id, created_at desc);

alter table
  public.lost_found_saved_vault_searches
  enable row level security;
revoke all on
  public.lost_found_saved_vault_searches
  from public, anon;
revoke all on
  public.lost_found_saved_vault_searches
  from authenticated;
grant select on
  public.lost_found_saved_vault_searches
  to authenticated;
drop policy if exists
  "Own lost saved vault searches only"
  on public.lost_found_saved_vault_searches;
create policy
  "Own lost saved vault searches only"
  on public.lost_found_saved_vault_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'lost_found_saved_vault_searches')
  then
    alter publication supabase_realtime add table
      public.lost_found_saved_vault_searches;
  end if;
end $$;

create or replace function
  public.lost_found_saved_vault_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'lost_found_saved_vault_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.lost_found_saved_vault_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.lost_found_saved_vault_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'lost_found_vault_enabled'
      and value = 'false');
$$;
revoke all on function
  public.lost_found_saved_vault_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- your own vault items, name,
-- category and status only; note
-- and photo are never matched or
-- in the payload. None while off
-- or while the item vault is off.
create or replace function
  public.my_lost_found_saved_vault_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .lost_found_saved_vault_searches_enabled();
  v_parent boolean := public
    .lost_found_saved_vault_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'lost_found_saved_vault_searches_views');
    perform public.bump_daily_stat(
      'lost_found_saved_vault_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', e.name,
                  'category', e.category,
                  'status', e.status)
                order by (e.status = 'lost') desc,
                  e.created_at desc, e.id)
              from public.lost_found_vault_items e
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where e.user_id = v_me
                and (s.status = ''
                  or e.status = s.status)
                and (lower(e.name) like
                      '%' || k.kw || '%'
                  or lower(e.category) like
                      '%' || k.kw || '%'
                  or lower(e.usual_place) like
                      '%' || k.kw || '%'
                  or (case e.status
                        when 'with_me'
                          then 'with me'
                        else 'lost' end)
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.lost_found_saved_vault_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_lost_found_saved_vault_searches(boolean)
  from public, anon;
grant execute on function
  public.my_lost_found_saved_vault_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central status (or
-- empty for any status).
create or replace function
  public.save_lost_found_saved_vault_search(
    p_id uuid,
    p_keyword text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.lost_found_saved_vault_searches_enabled()
      or not public
        .lost_found_saved_vault_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'with_me',
        'lost') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.lost_found_saved_vault_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.lost_found_saved_vault_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'lost_found_saved_vault_searches_added');
    perform public.bump_daily_stat(
      'lost_found_saved_vault_searches_added');
  else
    update public.lost_found_saved_vault_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'lost_found_saved_vault_searches_edited');
    perform public.bump_daily_stat(
      'lost_found_saved_vault_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_lost_found_saved_vault_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_lost_found_saved_vault_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_lost_found_saved_vault_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from
    public.lost_found_saved_vault_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'lost_found_saved_vault_searches_deleted');
  perform public.bump_daily_stat(
    'lost_found_saved_vault_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_lost_found_saved_vault_search(uuid)
  from public, anon;
grant execute on function
  public.delete_lost_found_saved_vault_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_lost_found_saved_vault_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundSavedVaultSearchesNow',
      (select count(*)
        from public.lost_found_saved_vault_searches),
    'lostFoundSavedVaultSearchPeopleNow',
      (select count(distinct user_id)
        from public.lost_found_saved_vault_searches),
    'lostFoundSavedVaultSearchesAdded',
      public.lifetime_stat(
        'lost_found_saved_vault_searches_added'),
    'lostFoundSavedVaultSearchesAddedToday',
      public.daily_stat(
        'lost_found_saved_vault_searches_added'),
    'lostFoundSavedVaultSearchesEdited',
      public.lifetime_stat(
        'lost_found_saved_vault_searches_edited'),
    'lostFoundSavedVaultSearchesDeleted',
      public.lifetime_stat(
        'lost_found_saved_vault_searches_deleted'),
    'lostFoundSavedVaultSearchViews',
      public.lifetime_stat(
        'lost_found_saved_vault_searches_views'),
    'lostFoundSavedVaultSearchViewsToday',
      public.daily_stat(
        'lost_found_saved_vault_searches_views'));
end;
$$;
revoke all on function
  public.admin_lost_found_saved_vault_search_stats()
  from public, anon;
grant execute on function
  public.admin_lost_found_saved_vault_search_stats()
  to authenticated;

create or replace function
  public
    .placements_saved_diary_searches_stage_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .placements_saved_diary_searches_enabled()
    and public
      .placement_saved_diary_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_diary_searches_stage_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .placements_saved_diary_searches_stage_filter_enabled()
  from public, anon, authenticated;

-- Saved diary searches read gains
-- the stage filter toggle state
-- (v729 SMALL); otherwise the v728
-- read is unchanged.
create or replace function
  public.my_placement_saved_diary_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placements_saved_diary_searches_enabled();
  v_parent boolean := public
    .placement_saved_diary_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_diary_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_diary_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'stageFilterEnabled', public
      .placements_saved_diary_searches_stage_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'stage', s.stage,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'company', e.company,
                  'date', to_char(e.entry_date,
                    'YYYY-MM-DD'),
                  'stage', e.stage)
                order by e.entry_date desc,
                  e.created_at desc, e.id)
              from public.placement_application_diary e
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where e.user_id = v_me
                and (s.stage = ''
                  or e.stage = s.stage)
                and (lower(e.company) like
                      '%' || k.kw || '%'
                  or lower(e.stage) like
                      '%' || k.kw || '%'
                  or lower(coalesce(e.note, ''))
                      like '%' || k.kw || '%'
                  or lower(coalesce(e.next_step, ''))
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_diary_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_diary_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_diary_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_placement_saved_diary_search_stage_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placements_saved_diary_searches_stage_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_diary_search_stage_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_diary_search_stage_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_placement_saved_diary_search_stage_filter()
  from public, anon;
grant execute on function
  public
    .record_placement_saved_diary_search_stage_filter()
  to authenticated;

-- Count-only stats; never any stage detail.
create or replace function
  public
    .admin_placement_saved_diary_search_stage_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedDiarySearchStageFilterUses',
      public.lifetime_stat(
        'placement_saved_diary_search_stage_filter_uses'),
    'placementSavedDiarySearchStageFilterUsesToday',
      public.daily_stat(
        'placement_saved_diary_search_stage_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_placement_saved_diary_search_stage_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_placement_saved_diary_search_stage_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
