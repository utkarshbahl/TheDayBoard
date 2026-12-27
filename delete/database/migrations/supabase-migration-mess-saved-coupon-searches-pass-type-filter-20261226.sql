-- Mess saved coupon searches (v668 BIG)
-- + Bus saved pass search type filter
-- (v668 SMALL). Saved coupon searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional central meal
-- type); the line naming their own mess coupons
-- that match (keyword in name or meal type) is
-- worked out on open on the server from their
-- own coupons only -- name, meal type, expiry,
-- status and coupons left as the wallet shows
-- them, never any coupon code or id in a match
-- -- nothing about a match is stored and no
-- alerts are sent. Type filter: plain All plus
-- each central pass type present in your own
-- saved pass searches, composing with the
-- own-search text; only a count of uses is
-- recorded, never which type. Lifetime counters
-- only grow. Bounds mirror
-- MESS_MENU.savedCouponSearches (meal types
-- central in MESS_MENU.couponWallet) and
-- BUS.savedPassSearches.typeFilter.

insert into public.site_settings (key, value) values
  ('mess_saved_coupon_searches_enabled', 'true'),
  ('bus_saved_pass_searches_type_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_saved_coupon_searches_added', 0),
  ('mess_saved_coupon_searches_edited', 0),
  ('mess_saved_coupon_searches_deleted', 0),
  ('mess_saved_coupon_searches_views', 0),
  ('mess_saved_coupon_search_type_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.mess_saved_coupon_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  meal_type text not null default ''
    check (meal_type in ('', 'any', 'breakfast',
      'lunch', 'snacks', 'dinner')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  mess_saved_coupon_searches_user_idx
  on public.mess_saved_coupon_searches
  (user_id, created_at desc);

alter table public.mess_saved_coupon_searches
  enable row level security;
revoke all on public.mess_saved_coupon_searches
  from public, anon;
revoke all on public.mess_saved_coupon_searches
  from authenticated;
grant select on public.mess_saved_coupon_searches
  to authenticated;
drop policy if exists
  "Own mess saved coupon searches only"
  on public.mess_saved_coupon_searches;
create policy
  "Own mess saved coupon searches only"
  on public.mess_saved_coupon_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'mess_saved_coupon_searches')
  then
    alter publication supabase_realtime add table
      public.mess_saved_coupon_searches;
  end if;
end $$;

create or replace function
  public.mess_saved_coupon_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'mess_saved_coupon_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.mess_saved_coupon_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.mess_saved_coupon_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_coupon_wallet_enabled();
$$;
revoke all on function
  public.mess_saved_coupon_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- mess coupons, by name, meal type, expiry,
-- status (expired, used up, expiring within the
-- central 7 days, else active -- as the wallet
-- derives it) and coupons left of total; never
-- any coupon code or id. None while off or
-- while the wallet is off.
create or replace function
  public.my_mess_saved_coupon_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.mess_saved_coupon_searches_enabled();
  v_parent boolean :=
    public.mess_saved_coupon_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'mess_saved_coupon_searches_views');
    perform public.bump_daily_stat(
      'mess_saved_coupon_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'mealType', s.meal_type,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', c.name,
                  'mealType', c.meal_type,
                  'expiryDate', c.expiry_date,
                  'status', case
                    when c.expiry_date < v_today
                      then 'expired'
                    when c.left_count <= 0
                      then 'used_up'
                    when c.expiry_date - v_today
                      between 0 and 7
                      then 'expiring'
                    else 'active' end,
                  'left', c.left_count,
                  'total', c.total)
                order by c.expiry_date, c.name)
              from public.mess_coupons c
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where c.user_id = v_me
                and (s.meal_type = ''
                  or c.meal_type = s.meal_type)
                and (
                  lower(c.name) like
                    '%' || k.kw || '%'
                  or lower(c.meal_type) like
                    '%' || k.kw || '%'
                  or lower(case c.meal_type
                       when 'any' then 'Any meal'
                       when 'breakfast'
                         then 'Breakfast'
                       when 'lunch' then 'Lunch'
                       when 'snacks' then 'Snacks'
                       else 'Dinner' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.mess_saved_coupon_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_mess_saved_coupon_searches(boolean)
  from public, anon;
grant execute on function
  public.my_mess_saved_coupon_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_mess_saved_coupon_search(
    p_id uuid,
    p_keyword text,
    p_meal_type text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_type text := btrim(coalesce(p_meal_type, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.mess_saved_coupon_searches_enabled()
      or not public
        .mess_saved_coupon_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_type not in ('', 'any', 'breakfast',
        'lunch', 'snacks', 'dinner') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.mess_saved_coupon_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.mess_saved_coupon_searches (
      user_id, keyword, meal_type)
    values (v_me, v_keyword, v_type)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'mess_saved_coupon_searches_added');
    perform public.bump_daily_stat(
      'mess_saved_coupon_searches_added');
  else
    update public.mess_saved_coupon_searches
    set keyword = v_keyword,
        meal_type = v_type,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'mess_saved_coupon_searches_edited');
    perform public.bump_daily_stat(
      'mess_saved_coupon_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_mess_saved_coupon_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_mess_saved_coupon_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_mess_saved_coupon_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.mess_saved_coupon_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_coupon_searches_deleted');
  perform public.bump_daily_stat(
    'mess_saved_coupon_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_mess_saved_coupon_search(uuid)
  from public, anon;
grant execute on function
  public.delete_mess_saved_coupon_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_mess_saved_coupon_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedCouponSearchesNow',
      (select count(*)
        from public.mess_saved_coupon_searches),
    'messSavedCouponSearchPeopleNow',
      (select count(distinct user_id)
        from public.mess_saved_coupon_searches),
    'messSavedCouponSearchesAdded',
      public.lifetime_stat(
        'mess_saved_coupon_searches_added'),
    'messSavedCouponSearchesAddedToday',
      public.daily_stat(
        'mess_saved_coupon_searches_added'),
    'messSavedCouponSearchesEdited',
      public.lifetime_stat(
        'mess_saved_coupon_searches_edited'),
    'messSavedCouponSearchesDeleted',
      public.lifetime_stat(
        'mess_saved_coupon_searches_deleted'),
    'messSavedCouponSearchViews',
      public.lifetime_stat(
        'mess_saved_coupon_searches_views'),
    'messSavedCouponSearchViewsToday',
      public.daily_stat(
        'mess_saved_coupon_searches_views'));
end;
$$;
revoke all on function
  public.admin_mess_saved_coupon_search_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_coupon_search_stats()
  to authenticated;

create or replace function
  public.bus_saved_pass_search_type_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_saved_pass_searches_enabled()
    and public
      .bus_saved_pass_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'bus_saved_pass_searches_type_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.bus_saved_pass_search_type_filter_enabled()
  from public, anon, authenticated;

-- Bus saved pass searches read gains the type
-- filter toggle state (v668 SMALL); otherwise
-- the v667 read is unchanged.
create or replace function
  public.my_bus_saved_pass_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.bus_saved_pass_searches_enabled();
  v_parent boolean :=
    public.bus_saved_pass_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'bus_saved_pass_searches_views');
    perform public.bump_daily_stat(
      'bus_saved_pass_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'typeFilterEnabled', public
      .bus_saved_pass_search_type_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'passType', s.pass_type,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', p.name,
                  'passType', p.pass_type,
                  'expiryDate', p.expiry_date,
                  'status', case
                    when p.expiry_date < v_today
                      then 'expired'
                    when p.trips_left is not null
                      and p.trips_left <= 0
                      then 'used_up'
                    when p.expiry_date - v_today
                      between 0 and 7
                      then 'expiring'
                    else 'active' end,
                  'tripsLeft', p.trips_left)
                order by p.expiry_date, p.name)
              from public.bus_passes p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.user_id = v_me
                and (s.pass_type = ''
                  or p.pass_type = s.pass_type)
                and (
                  lower(p.name) like
                    '%' || k.kw || '%'
                  or lower(p.pass_type) like
                    '%' || k.kw || '%'
                  or lower(replace(p.pass_type, '_', ' '))
                    like '%' || k.kw || '%'
                  or lower(case p.pass_type
                       when 'monthly' then 'Monthly pass'
                       when 'semester'
                         then 'Semester pass'
                       when 'trip_card' then 'Trip card'
                       when 'student' then 'Student pass'
                       else 'Other pass' end) like
                    '%' || k.kw || '%'
                  or lower(p.from_stop) like
                    '%' || k.kw || '%'
                  or lower(p.to_stop) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.bus_saved_pass_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_bus_saved_pass_searches(boolean)
  from public, anon;
grant execute on function
  public.my_bus_saved_pass_searches(boolean)
  to authenticated;


-- Count a type-filter use; never which type.
create or replace function
  public.record_bus_saved_pass_search_type_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .bus_saved_pass_search_type_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_saved_pass_search_type_filter_uses');
  perform public.bump_daily_stat(
    'bus_saved_pass_search_type_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_saved_pass_search_type_filter()
  from public, anon;
grant execute on function
  public.record_bus_saved_pass_search_type_filter()
  to authenticated;

create or replace function
  public.admin_bus_saved_pass_search_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busSavedPassSearchTypeFilterUses',
      public.lifetime_stat(
        'bus_saved_pass_search_type_filter_uses'),
    'busSavedPassSearchTypeFilterUsesToday',
      public.daily_stat(
        'bus_saved_pass_search_type_filter_uses'));
end;
$$;
revoke all on function
  public.admin_bus_saved_pass_search_type_filter_stats()
  from public, anon;
grant execute on function
  public.admin_bus_saved_pass_search_type_filter_stats()
  to authenticated;
