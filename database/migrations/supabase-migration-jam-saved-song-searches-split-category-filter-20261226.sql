-- Jam saved song searches (v638 BIG) + Split
-- saved expense search category filter
-- (v638 SMALL).
-- Saved song searches: a signed-in person keeps
-- their own searches only (a keyword plus an
-- optional artist); the line naming songs from
-- their own Jam history that match is worked out
-- on open from their own history, nothing about
-- a match is stored and no alerts are sent.
-- Category filter: plain All plus each central
-- category present in your own saved expense
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- category. Lifetime counters only grow. Bounds
-- mirror LISTENING.savedSongSearches and
-- SPLIT.savedSearches.categoryFilter.

insert into public.site_settings (key, value) values
  ('jam_saved_song_searches_enabled', 'true'),
  ('split_saved_expense_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_saved_song_searches_added', 0),
  ('jam_saved_song_searches_edited', 0),
  ('jam_saved_song_searches_deleted', 0),
  ('jam_saved_song_searches_views', 0),
  ('jam_saved_song_searches_taps', 0),
  ('split_saved_expense_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.jam_saved_song_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  artist text not null default ''
    check (char_length(btrim(artist)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  jam_saved_song_searches_user_idx
  on public.jam_saved_song_searches
  (user_id, created_at desc);

alter table public.jam_saved_song_searches
  enable row level security;
revoke all on public.jam_saved_song_searches
  from public, anon;
revoke all on public.jam_saved_song_searches
  from authenticated;
grant select on public.jam_saved_song_searches
  to authenticated;
drop policy if exists "Own jam saved song searches only"
  on public.jam_saved_song_searches;
create policy "Own jam saved song searches only"
  on public.jam_saved_song_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'jam_saved_song_searches') then
    alter publication supabase_realtime
      add table public.jam_saved_song_searches;
  end if;
end $$;

create or replace function
  public.jam_saved_song_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_saved_song_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.jam_saved_song_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_jam_saved_song_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.jam_saved_song_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'jam_saved_song_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_song_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'artist', s.artist,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_song_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_song_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_song_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_jam_saved_song_search(
    p_id uuid,
    p_keyword text,
    p_artist text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_artist text := btrim(coalesce(p_artist, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_saved_song_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_artist) > 80 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.jam_saved_song_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.jam_saved_song_searches (
      user_id, keyword, artist)
    values (v_me, v_keyword, v_artist)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'jam_saved_song_searches_added');
    perform public.bump_daily_stat(
      'jam_saved_song_searches_added');
  else
    update public.jam_saved_song_searches
    set keyword = v_keyword,
        artist = v_artist,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'jam_saved_song_searches_edited');
    perform public.bump_daily_stat(
      'jam_saved_song_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_jam_saved_song_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_jam_saved_song_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_jam_saved_song_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.jam_saved_song_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_song_searches_deleted');
  perform public.bump_daily_stat(
    'jam_saved_song_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_jam_saved_song_search(uuid)
  from public, anon;
grant execute on function
  public.delete_jam_saved_song_search(uuid)
  to authenticated;

-- Count a tap into the room song search; never
-- which search.
create or replace function
  public.record_jam_saved_song_search_tap()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_saved_song_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_song_searches_taps');
  perform public.bump_daily_stat(
    'jam_saved_song_searches_taps');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_jam_saved_song_search_tap()
  from public, anon;
grant execute on function
  public.record_jam_saved_song_search_tap()
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_jam_saved_song_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedSongSearchesNow', (select count(*)
      from public.jam_saved_song_searches),
    'jamSavedSongSearchPeopleNow',
      (select count(distinct user_id)
        from public.jam_saved_song_searches),
    'jamSavedSongSearchesAdded',
      public.lifetime_stat(
        'jam_saved_song_searches_added'),
    'jamSavedSongSearchesAddedToday',
      public.daily_stat(
        'jam_saved_song_searches_added'),
    'jamSavedSongSearchesEdited',
      public.lifetime_stat(
        'jam_saved_song_searches_edited'),
    'jamSavedSongSearchesDeleted',
      public.lifetime_stat(
        'jam_saved_song_searches_deleted'),
    'jamSavedSongSearchViews',
      public.lifetime_stat(
        'jam_saved_song_searches_views'),
    'jamSavedSongSearchViewsToday',
      public.daily_stat(
        'jam_saved_song_searches_views'),
    'jamSavedSongSearchTaps',
      public.lifetime_stat(
        'jam_saved_song_searches_taps'),
    'jamSavedSongSearchTapsToday',
      public.daily_stat(
        'jam_saved_song_searches_taps'));
end;
$$;
revoke all on function
  public.admin_jam_saved_song_search_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_song_search_stats()
  to authenticated;

-- Split saved expense searches read gains the
-- category filter toggle state (v638 SMALL);
-- otherwise the v637 read is unchanged.
create or replace function
  public.split_saved_expense_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_expense_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_expense_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_expense_search_category_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_split_saved_expense_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_expense_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'split_saved_expense_searches_views');
    perform public.bump_daily_stat(
      'split_saved_expense_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'categoryFilterEnabled', public
      .split_saved_expense_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_expense_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_expense_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_expense_searches(boolean)
  to authenticated;

-- Count a category-filter use; never which
-- category.
create or replace function
  public.record_split_saved_expense_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_expense_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_expense_search_category_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_expense_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_expense_search_category_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_expense_search_category_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_expense_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedExpenseSearchCategoryFilterUses',
      public.lifetime_stat(
        'split_saved_expense_search_category_filter_uses'),
    'splitSavedExpenseSearchCategoryFilterUsesToday',
      public.daily_stat(
        'split_saved_expense_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_expense_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_expense_search_category_filter_stats()
  to authenticated;
