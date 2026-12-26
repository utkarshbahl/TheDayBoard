-- Clubs saved searches (v632 BIG) + Lost & Found
-- saved search kind filter (v632 SMALL).
-- Saved searches: a signed-in person keeps their own
-- club searches only (keyword, category from the
-- central CLUBS labels or all); the match line
-- against the central CLUBS list is worked out on
-- the device, nothing about a match is stored and
-- no alerts are sent.
-- Kind filter: plain All/Lost/Found over your own
-- Lost & Found saved searches, composing with the
-- own-search text; only a count of uses is
-- recorded, never the kind.
-- Lifetime counters only grow. Bounds mirror
-- CLUBS.savedSearches and
-- LOST_FOUND.savedSearches.kindFilter.

insert into public.site_settings (key, value) values
  ('clubs_saved_searches_enabled', 'true'),
  ('lost_found_saved_searches_kind_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_saved_searches_added', 0),
  ('clubs_saved_searches_edited', 0),
  ('clubs_saved_searches_deleted', 0),
  ('clubs_saved_searches_views', 0),
  ('lost_found_saved_search_kind_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 1 and 80),
  category text not null default 'all'
    check (category in ('all', 'tech', 'cultural',
      'sports')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists club_saved_searches_user_idx
  on public.club_saved_searches
  (user_id, created_at desc);

alter table public.club_saved_searches
  enable row level security;
revoke all on public.club_saved_searches
  from public, anon;
revoke all on public.club_saved_searches
  from authenticated;
grant select on public.club_saved_searches
  to authenticated;
drop policy if exists "Own club saved searches only"
  on public.club_saved_searches;
create policy "Own club saved searches only"
  on public.club_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'club_saved_searches') then
    alter publication supabase_realtime
      add table public.club_saved_searches;
  end if;
end $$;

create or replace function
  public.clubs_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.clubs_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.lost_found_saved_searches_kind_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.lost_found_saved_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'lost_found_saved_searches_kind_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.lost_found_saved_searches_kind_filter_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_clubs_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.clubs_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'clubs_saved_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_searches_views');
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
      from public.club_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_clubs_saved_search(
    p_id uuid,
    p_keyword text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := coalesce(p_category, '');
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.clubs_saved_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 1 and 80
      or v_category not in ('all', 'tech', 'cultural',
        'sports') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.club_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.club_saved_searches (
      user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_saved_searches_added');
    perform public.bump_daily_stat(
      'clubs_saved_searches_added');
  else
    update public.club_saved_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'clubs_saved_searches_edited');
    perform public.bump_daily_stat(
      'clubs_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_clubs_saved_search(
  uuid, text, text)
  from public, anon;
grant execute on function public.save_clubs_saved_search(
  uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_clubs_saved_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.club_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_searches_deleted');
  perform public.bump_daily_stat(
    'clubs_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_clubs_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_clubs_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_clubs_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedSearchesNow', (select count(*)
      from public.club_saved_searches),
    'clubsSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.club_saved_searches),
    'clubsSavedSearchesAdded', public.lifetime_stat(
      'clubs_saved_searches_added'),
    'clubsSavedSearchesAddedToday',
      public.daily_stat('clubs_saved_searches_added'),
    'clubsSavedSearchesEdited', public.lifetime_stat(
      'clubs_saved_searches_edited'),
    'clubsSavedSearchesDeleted', public.lifetime_stat(
      'clubs_saved_searches_deleted'),
    'clubsSavedSearchViews', public.lifetime_stat(
      'clubs_saved_searches_views'),
    'clubsSavedSearchViewsToday',
      public.daily_stat('clubs_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_clubs_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_saved_search_stats()
  to authenticated;

-- Lost saved searches read gains the kind-filter
-- toggle state (v632 SMALL); otherwise the v631
-- read is unchanged.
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
    'kindFilterEnabled',
      public.lost_found_saved_searches_kind_filter_enabled(),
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

-- Count a kind-filter use; never the kind.
create or replace function
  public.record_lost_found_saved_search_kind_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .lost_found_saved_searches_kind_filter_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'lost_found_saved_search_kind_filter_uses');
  perform public.bump_daily_stat(
    'lost_found_saved_search_kind_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_lost_found_saved_search_kind_filter()
  from public, anon;
grant execute on function
  public.record_lost_found_saved_search_kind_filter()
  to authenticated;

create or replace function
  public.admin_lost_found_saved_search_kind_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostSavedSearchKindFilterUses', public.lifetime_stat(
      'lost_found_saved_search_kind_filter_uses'),
    'lostSavedSearchKindFilterUsesToday',
      public.daily_stat(
        'lost_found_saved_search_kind_filter_uses'));
end;
$$;
revoke all on function
  public.admin_lost_found_saved_search_kind_filter_stats()
  from public, anon;
grant execute on function
  public.admin_lost_found_saved_search_kind_filter_stats()
  to authenticated;
