-- Academics saved resource searches (v635 BIG) +
-- Mess saved dish search meal filter (v635 SMALL).
-- Saved resource searches: a signed-in person
-- keeps their own searches only (keyword plus an
-- optional subject; subjects are their own words
-- in Resources, no central subject/type list);
-- the line naming their own saved links that
-- match is worked out on open from their links,
-- nothing about a match is stored and no alerts
-- are sent.
-- Meal filter: plain All plus each central meal
-- present in your own saved dish searches,
-- composing with the own-search text; only a
-- count of uses is recorded, never which meal.
-- Lifetime counters only grow. Bounds mirror
-- ACADEMICS.resources.savedSearches and
-- MESS_MENU.savedDishSearches.mealFilter.

insert into public.site_settings (key, value) values
  ('academics_saved_resource_searches_enabled', 'true'),
  ('mess_saved_dish_searches_meal_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_saved_resource_searches_added', 0),
  ('academics_saved_resource_searches_edited', 0),
  ('academics_saved_resource_searches_deleted', 0),
  ('academics_saved_resource_searches_views', 0),
  ('mess_saved_dish_search_meal_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.academics_saved_resource_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword)) between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists academics_saved_resource_searches_user_idx
  on public.academics_saved_resource_searches
  (user_id, created_at desc);

alter table public.academics_saved_resource_searches
  enable row level security;
revoke all on public.academics_saved_resource_searches
  from public, anon;
revoke all on public.academics_saved_resource_searches
  from authenticated;
grant select on public.academics_saved_resource_searches
  to authenticated;
drop policy if exists "Own academics saved resource searches only"
  on public.academics_saved_resource_searches;
create policy "Own academics saved resource searches only"
  on public.academics_saved_resource_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_saved_resource_searches') then
    alter publication supabase_realtime
      add table public.academics_saved_resource_searches;
  end if;
end $$;

create or replace function
  public.academics_saved_resource_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('resources_enabled',
      'academics_saved_resource_searches_enabled')
      and value = 'false');
$$;
revoke all on function
  public.academics_saved_resource_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off).
create or replace function
  public.my_academics_saved_resource_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_resource_searches_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'academics_saved_resource_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_resource_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_resource_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_resource_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_resource_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_academics_saved_resource_search(
    p_id uuid,
    p_keyword text,
    p_subject text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.academics_saved_resource_searches_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.academics_saved_resource_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_saved_resource_searches (
      user_id, keyword, subject)
    values (v_me, v_keyword, v_subject)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'academics_saved_resource_searches_added');
    perform public.bump_daily_stat(
      'academics_saved_resource_searches_added');
  else
    update public.academics_saved_resource_searches
    set keyword = v_keyword,
        subject = v_subject,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'academics_saved_resource_searches_edited');
    perform public.bump_daily_stat(
      'academics_saved_resource_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_academics_saved_resource_search(
  uuid, text, text)
  from public, anon;
grant execute on function public.save_academics_saved_resource_search(
  uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_academics_saved_resource_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.academics_saved_resource_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_resource_searches_deleted');
  perform public.bump_daily_stat(
    'academics_saved_resource_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_academics_saved_resource_search(uuid)
  from public, anon;
grant execute on function
  public.delete_academics_saved_resource_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_academics_saved_resource_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedResourceSearchesNow', (select count(*)
      from public.academics_saved_resource_searches),
    'academicsSavedResourceSearchPeopleNow',
      (select count(distinct user_id)
        from public.academics_saved_resource_searches),
    'academicsSavedResourceSearchesAdded', public.lifetime_stat(
      'academics_saved_resource_searches_added'),
    'academicsSavedResourceSearchesAddedToday',
      public.daily_stat('academics_saved_resource_searches_added'),
    'academicsSavedResourceSearchesEdited', public.lifetime_stat(
      'academics_saved_resource_searches_edited'),
    'academicsSavedResourceSearchesDeleted', public.lifetime_stat(
      'academics_saved_resource_searches_deleted'),
    'academicsSavedResourceSearchViews', public.lifetime_stat(
      'academics_saved_resource_searches_views'),
    'academicsSavedResourceSearchViewsToday',
      public.daily_stat('academics_saved_resource_searches_views'));
end;
$$;
revoke all on function
  public.admin_academics_saved_resource_search_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_resource_search_stats()
  to authenticated;

-- Mess saved dish searches read gains the meal
-- filter toggle state (v635 SMALL); otherwise the
-- v634 read is unchanged.
create or replace function
  public.mess_saved_dish_searches_meal_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_saved_dish_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'mess_saved_dish_searches_meal_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.mess_saved_dish_searches_meal_filter_enabled()
  from public, anon, authenticated;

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
    'mealFilterEnabled',
      public.mess_saved_dish_searches_meal_filter_enabled(),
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

-- Count a meal-filter use; never which meal.
create or replace function
  public.record_mess_saved_dish_search_meal_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .mess_saved_dish_searches_meal_filter_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_dish_search_meal_filter_uses');
  perform public.bump_daily_stat(
    'mess_saved_dish_search_meal_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_mess_saved_dish_search_meal_filter()
  from public, anon;
grant execute on function
  public.record_mess_saved_dish_search_meal_filter()
  to authenticated;

create or replace function
  public.admin_mess_saved_dish_search_meal_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedDishSearchMealFilterUses',
      public.lifetime_stat(
        'mess_saved_dish_search_meal_filter_uses'),
    'messSavedDishSearchMealFilterUsesToday',
      public.daily_stat(
        'mess_saved_dish_search_meal_filter_uses'));
end;
$$;
revoke all on function
  public.admin_mess_saved_dish_search_meal_filter_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_dish_search_meal_filter_stats()
  to authenticated;
