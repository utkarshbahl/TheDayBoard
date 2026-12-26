-- Lost & Found saved searches (v631 BIG) + Academics
-- pinned formula sheets (v631 SMALL).
-- Saved searches: a signed-in person keeps their own
-- searches only (keyword, kind All/Lost/Found,
-- category from the central filter list or all);
-- the match line against current approved listings
-- is worked out on the device, nothing about a
-- match is stored and no alerts are sent.
-- Pinned formula sheets: pin or unpin your own sheet
-- so pinned ones show first, composing with search
-- and the subject filter; only counts are recorded,
-- never any sheet detail.
-- Lifetime counters only grow. Bounds mirror
-- LOST_FOUND.savedSearches and
-- ACADEMICS.formulaSheetVault.pinned.

insert into public.site_settings (key, value) values
  ('lost_found_saved_searches_enabled', 'true'),
  ('academics_formula_sheet_pinned_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('lost_found_saved_searches_added', 0),
  ('lost_found_saved_searches_edited', 0),
  ('lost_found_saved_searches_deleted', 0),
  ('lost_found_saved_searches_views', 0),
  ('academics_formula_sheet_pinned_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.lost_found_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 1 and 80),
  kind text not null default 'all'
    check (kind in ('all', 'lost', 'found')),
  category text not null default 'all'
    check (category in ('all', 'electronics', 'documents',
      'keys-wallet', 'study', 'clothing', 'bag',
      'everyday', 'other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lost_found_saved_searches_user_idx
  on public.lost_found_saved_searches
  (user_id, created_at desc);

alter table public.lost_found_saved_searches
  enable row level security;
revoke all on public.lost_found_saved_searches
  from public, anon;
revoke all on public.lost_found_saved_searches
  from authenticated;
grant select on public.lost_found_saved_searches
  to authenticated;
drop policy if exists "Own saved searches only"
  on public.lost_found_saved_searches;
create policy "Own saved searches only"
  on public.lost_found_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'lost_found_saved_searches') then
    alter publication supabase_realtime
      add table public.lost_found_saved_searches;
  end if;
end $$;

alter table public.academics_formula_sheets
  add column if not exists pinned boolean not null
  default false;

create or replace function
  public.lost_found_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'lost_found_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.lost_found_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_formula_sheet_pinned_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_formula_sheet_vault_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'academics_formula_sheet_pinned_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_formula_sheet_pinned_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_lost_found_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.lost_found_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'lost_found_saved_searches_views');
    perform public.bump_daily_stat(
      'lost_found_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'kind', s.kind,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.lost_found_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_lost_found_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_lost_found_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_lost_found_saved_search(
    p_id uuid,
    p_keyword text,
    p_kind text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_kind text := coalesce(p_kind, '');
  v_category text := coalesce(p_category, '');
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.lost_found_saved_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 1 and 80
      or v_kind not in ('all', 'lost', 'found')
      or v_category not in ('all', 'electronics',
        'documents', 'keys-wallet', 'study', 'clothing',
        'bag', 'everyday', 'other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.lost_found_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.lost_found_saved_searches (
      user_id, keyword, kind, category)
    values (v_me, v_keyword, v_kind, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'lost_found_saved_searches_added');
    perform public.bump_daily_stat(
      'lost_found_saved_searches_added');
  else
    update public.lost_found_saved_searches
    set keyword = v_keyword,
        kind = v_kind,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'lost_found_saved_searches_edited');
    perform public.bump_daily_stat(
      'lost_found_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_lost_found_saved_search(
  uuid, text, text, text)
  from public, anon;
grant execute on function public.save_lost_found_saved_search(
  uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_lost_found_saved_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.lost_found_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'lost_found_saved_searches_deleted');
  perform public.bump_daily_stat(
    'lost_found_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_lost_found_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_lost_found_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_lost_found_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostSavedSearchesNow', (select count(*)
      from public.lost_found_saved_searches),
    'lostSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.lost_found_saved_searches),
    'lostSavedSearchesAdded', public.lifetime_stat(
      'lost_found_saved_searches_added'),
    'lostSavedSearchesAddedToday',
      public.daily_stat('lost_found_saved_searches_added'),
    'lostSavedSearchesEdited', public.lifetime_stat(
      'lost_found_saved_searches_edited'),
    'lostSavedSearchesDeleted', public.lifetime_stat(
      'lost_found_saved_searches_deleted'),
    'lostSavedSearchViews', public.lifetime_stat(
      'lost_found_saved_searches_views'),
    'lostSavedSearchViewsToday',
      public.daily_stat('lost_found_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_lost_found_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_lost_found_saved_search_stats()
  to authenticated;

-- Formula sheet read gains pinned + pinned toggle
-- state (v631 SMALL); otherwise the v630 read is
-- unchanged.
create or replace function
  public.my_academics_formula_sheets(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_formula_sheet_vault_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'academics_formula_sheet_vault_views');
    perform public.bump_daily_stat(
      'academics_formula_sheet_vault_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'pinnedEnabled',
      public.academics_formula_sheet_pinned_enabled(),
    'sheets', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'title', s.title,
          'subject', s.subject,
          'unitTopic', s.unit_topic,
          'formulas', s.formulas,
          'link', s.link,
          'pinned', s.pinned,
          'createdAt', s.created_at)
        order by s.created_at desc, s.title)
      from public.academics_formula_sheets s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_formula_sheets(boolean)
  from public, anon;
grant execute on function
  public.my_academics_formula_sheets(boolean)
  to authenticated;

-- Pin or unpin your own formula sheet.
create or replace function
  public.set_academics_formula_sheet_pinned(
    p_item_id uuid,
    p_pinned boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_formula_sheet_pinned_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.academics_formula_sheets
  set pinned = coalesce(p_pinned, false),
      updated_at = now()
  where id = p_item_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own formula sheets only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_formula_sheet_pinned_uses');
  perform public.bump_daily_stat(
    'academics_formula_sheet_pinned_uses');
  return jsonb_build_object('ok', true,
    'pinned', coalesce(p_pinned, false));
end;
$$;
revoke all on function
  public.set_academics_formula_sheet_pinned(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_academics_formula_sheet_pinned(uuid, boolean)
  to authenticated;

create or replace function
  public.admin_academics_formula_sheet_pinned_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'formulaSheetPinnedNow', (select count(*)
      from public.academics_formula_sheets where pinned),
    'formulaSheetPinnedUses', public.lifetime_stat(
      'academics_formula_sheet_pinned_uses'),
    'formulaSheetPinnedUsesToday',
      public.daily_stat('academics_formula_sheet_pinned_uses'));
end;
$$;
revoke all on function
  public.admin_academics_formula_sheet_pinned_stats()
  from public, anon;
grant execute on function
  public.admin_academics_formula_sheet_pinned_stats()
  to authenticated;
