-- Mess saved dish searches (v634 BIG, fallback: bus
-- saved trips already cover saved routes) + People
-- saved search kind filter (v634 SMALL).
-- Saved dish searches: a signed-in person keeps
-- their own dish searches only (keyword, any meal
-- or a central meal); the line naming the days and
-- meals this week is worked out on open from the
-- existing menu, nothing about a match is stored
-- and no alerts are sent.
-- Kind filter: plain All, Everyone or Online only
-- over your own saved people searches by kind,
-- composing with the own-search text; only a count
-- of uses is recorded, never which kind.
-- Lifetime counters only grow. Bounds mirror
-- MESS_MENU.savedDishSearches and
-- PEOPLE.savedSearches.kindFilter.

insert into public.site_settings (key, value) values
  ('mess_saved_dish_searches_enabled', 'true'),
  ('people_saved_searches_kind_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_saved_dish_searches_added', 0),
  ('mess_saved_dish_searches_edited', 0),
  ('mess_saved_dish_searches_deleted', 0),
  ('mess_saved_dish_searches_views', 0),
  ('people_saved_search_kind_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_saved_dish_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  meal text not null default 'any'
    check (meal in
      ('any', 'breakfast', 'lunch', 'snacks', 'dinner')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mess_saved_dish_searches_user_idx
  on public.mess_saved_dish_searches
  (user_id, created_at desc);

alter table public.mess_saved_dish_searches
  enable row level security;
revoke all on public.mess_saved_dish_searches
  from public, anon;
revoke all on public.mess_saved_dish_searches
  from authenticated;
grant select on public.mess_saved_dish_searches
  to authenticated;
drop policy if exists "Own mess saved dish searches only"
  on public.mess_saved_dish_searches;
create policy "Own mess saved dish searches only"
  on public.mess_saved_dish_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_saved_dish_searches') then
    alter publication supabase_realtime
      add table public.mess_saved_dish_searches;
  end if;
end $$;

create or replace function
  public.mess_saved_dish_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'mess_saved_dish_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.mess_saved_dish_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_saved_searches_kind_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_saved_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_saved_searches_kind_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_saved_searches_kind_filter_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_mess_saved_dish_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.mess_saved_dish_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'mess_saved_dish_searches_views');
    perform public.bump_daily_stat(
      'mess_saved_dish_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'meal', s.meal,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.mess_saved_dish_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_mess_saved_dish_searches(boolean)
  from public, anon;
grant execute on function
  public.my_mess_saved_dish_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_mess_saved_dish_search(
    p_id uuid,
    p_keyword text,
    p_meal text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_meal text := coalesce(p_meal, '');
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.mess_saved_dish_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_meal not in
        ('any', 'breakfast', 'lunch', 'snacks', 'dinner') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.mess_saved_dish_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.mess_saved_dish_searches (
      user_id, keyword, meal)
    values (v_me, v_keyword, v_meal)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'mess_saved_dish_searches_added');
    perform public.bump_daily_stat(
      'mess_saved_dish_searches_added');
  else
    update public.mess_saved_dish_searches
    set keyword = v_keyword,
        meal = v_meal,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'mess_saved_dish_searches_edited');
    perform public.bump_daily_stat(
      'mess_saved_dish_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_mess_saved_dish_search(
  uuid, text, text)
  from public, anon;
grant execute on function public.save_mess_saved_dish_search(
  uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_mess_saved_dish_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.mess_saved_dish_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_dish_searches_deleted');
  perform public.bump_daily_stat(
    'mess_saved_dish_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_mess_saved_dish_search(uuid)
  from public, anon;
grant execute on function
  public.delete_mess_saved_dish_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_mess_saved_dish_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedDishSearchesNow', (select count(*)
      from public.mess_saved_dish_searches),
    'messSavedDishSearchPeopleNow',
      (select count(distinct user_id)
        from public.mess_saved_dish_searches),
    'messSavedDishSearchesAdded', public.lifetime_stat(
      'mess_saved_dish_searches_added'),
    'messSavedDishSearchesAddedToday',
      public.daily_stat('mess_saved_dish_searches_added'),
    'messSavedDishSearchesEdited', public.lifetime_stat(
      'mess_saved_dish_searches_edited'),
    'messSavedDishSearchesDeleted', public.lifetime_stat(
      'mess_saved_dish_searches_deleted'),
    'messSavedDishSearchViews', public.lifetime_stat(
      'mess_saved_dish_searches_views'),
    'messSavedDishSearchViewsToday',
      public.daily_stat('mess_saved_dish_searches_views'));
end;
$$;
revoke all on function
  public.admin_mess_saved_dish_search_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_dish_search_stats()
  to authenticated;

-- People saved searches read gains the kind-filter
-- toggle state (v634 SMALL); otherwise the v633
-- read is unchanged.
create or replace function
  public.my_people_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_saved_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'people_saved_searches_views');
    perform public.bump_daily_stat(
      'people_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'kindFilterEnabled',
      public.people_saved_searches_kind_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'filter', s.filter,
          'createdAt', s.created_at,
          'matches', case when v_enabled then coalesce((
            select jsonb_agg('@' || p.username
                     order by p.username)
            from public.user_profiles p
            where p.id <> v_me
              and p.username is not null
              and p.is_active = true
              and coalesce(p.is_discoverable, true) = true
              and (p.username ilike
                     '%' || replace(replace(replace(
                       s.keyword, '\', '\\'),
                       '%', '\%'), '_', '\_') || '%'
                   escape '\'
                or coalesce(p.display_name, '') ilike
                     '%' || replace(replace(replace(
                       s.keyword, '\', '\\'),
                       '%', '\%'), '_', '\_') || '%'
                   escape '\')
              and not exists (
                select 1 from public.user_blocks b
                where (b.blocker_id = v_me
                       and b.blocked_id = p.id)
                   or (b.blocker_id = p.id
                       and b.blocked_id = v_me))
              and (s.filter = 'all' or exists (
                select 1 from public.user_presence pr
                where pr.user_id = p.id
                  and pr.last_seen_at
                      > now() - interval '60 seconds'
                  and (pr.is_online = true
                       or pr.offline_at
                          > now() - interval '5 seconds')))),
            '[]'::jsonb)
          else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_searches(boolean)
  to authenticated;


-- Count a kind-filter use; never which kind.
create or replace function
  public.record_people_saved_search_kind_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_saved_searches_kind_filter_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_search_kind_filter_uses');
  perform public.bump_daily_stat(
    'people_saved_search_kind_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_saved_search_kind_filter()
  from public, anon;
grant execute on function
  public.record_people_saved_search_kind_filter()
  to authenticated;

create or replace function
  public.admin_people_saved_search_kind_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedSearchKindFilterUses',
      public.lifetime_stat(
        'people_saved_search_kind_filter_uses'),
    'peopleSavedSearchKindFilterUsesToday',
      public.daily_stat(
        'people_saved_search_kind_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_saved_search_kind_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_search_kind_filter_stats()
  to authenticated;
