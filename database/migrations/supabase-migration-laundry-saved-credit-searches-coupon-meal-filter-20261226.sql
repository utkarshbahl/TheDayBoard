-- Laundry saved credit searches (v669 BIG)
-- + Mess saved coupon search meal filter
-- (v669 SMALL). Saved credit searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional central wash
-- type); the line naming their own laundry
-- credits that match (keyword in name or wash
-- type) is worked out on open on the server
-- from their own credits only -- name, wash
-- type, expiry, status and credits left as the
-- tracker shows them, never any credit code or
-- id in a match -- nothing about a match is
-- stored and no alerts are sent. Meal filter:
-- plain All plus each central meal type present
-- in your own saved coupon searches, composing
-- with the own-search text; only a count of
-- uses is recorded, never which meal type.
-- Lifetime counters only grow. Bounds mirror
-- LAUNDRY.savedCreditSearches (wash types
-- central in LAUNDRY.creditTracker) and
-- MESS_MENU.savedCouponSearches.mealFilter.

insert into public.site_settings (key, value) values
  ('laundry_saved_credit_searches_enabled', 'true'),
  ('mess_saved_coupon_searches_meal_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('laundry_saved_credit_searches_added', 0),
  ('laundry_saved_credit_searches_edited', 0),
  ('laundry_saved_credit_searches_deleted', 0),
  ('laundry_saved_credit_searches_views', 0),
  ('mess_saved_coupon_search_meal_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.laundry_saved_credit_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  wash_type text not null default ''
    check (wash_type in ('', 'any', 'regular',
      'whites', 'delicates', 'heavy', 'ironing',
      'dry_clean')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  laundry_saved_credit_searches_user_idx
  on public.laundry_saved_credit_searches
  (user_id, created_at desc);

alter table public.laundry_saved_credit_searches
  enable row level security;
revoke all on public.laundry_saved_credit_searches
  from public, anon;
revoke all on public.laundry_saved_credit_searches
  from authenticated;
grant select on public.laundry_saved_credit_searches
  to authenticated;
drop policy if exists
  "Own laundry saved credit searches only"
  on public.laundry_saved_credit_searches;
create policy
  "Own laundry saved credit searches only"
  on public.laundry_saved_credit_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'laundry_saved_credit_searches')
  then
    alter publication supabase_realtime add table
      public.laundry_saved_credit_searches;
  end if;
end $$;

create or replace function
  public.laundry_saved_credit_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'laundry_saved_credit_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.laundry_saved_credit_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.laundry_saved_credit_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_credit_tracker_enabled();
$$;
revoke all on function
  public.laundry_saved_credit_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- laundry credits, by name, wash type, expiry,
-- status (expired, used up, expiring within the
-- central 7 days, else active -- as the tracker
-- derives it) and credits left of total; never
-- any credit code or id. None while off or
-- while the tracker is off.
create or replace function
  public.my_laundry_saved_credit_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.laundry_saved_credit_searches_enabled();
  v_parent boolean :=
    public.laundry_saved_credit_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'laundry_saved_credit_searches_views');
    perform public.bump_daily_stat(
      'laundry_saved_credit_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'washType', s.wash_type,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', c.name,
                  'washType', c.wash_type,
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
              from public.laundry_credits c
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where c.user_id = v_me
                and (s.wash_type = ''
                  or c.wash_type = s.wash_type)
                and (
                  lower(c.name) like
                    '%' || k.kw || '%'
                  or lower(c.wash_type) like
                    '%' || k.kw || '%'
                  or lower(replace(c.wash_type, '_', ' '))
                    like
                    '%' || k.kw || '%'
                  or lower(case c.wash_type
                       when 'any' then 'Any wash'
                       when 'regular'
                         then 'Regular wash'
                       when 'whites' then 'Whites'
                       when 'delicates'
                         then 'Delicates'
                       when 'heavy'
                         then 'Heavy / bedding'
                       when 'ironing' then 'Ironing'
                       else 'Dry clean' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.laundry_saved_credit_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_saved_credit_searches(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_saved_credit_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_laundry_saved_credit_search(
    p_id uuid,
    p_keyword text,
    p_wash_type text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_type text := btrim(coalesce(p_wash_type, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.laundry_saved_credit_searches_enabled()
      or not public
        .laundry_saved_credit_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_type not in ('', 'any', 'regular',
        'whites', 'delicates', 'heavy', 'ironing',
        'dry_clean') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.laundry_saved_credit_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.laundry_saved_credit_searches (
      user_id, keyword, wash_type)
    values (v_me, v_keyword, v_type)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'laundry_saved_credit_searches_added');
    perform public.bump_daily_stat(
      'laundry_saved_credit_searches_added');
  else
    update public.laundry_saved_credit_searches
    set keyword = v_keyword,
        wash_type = v_type,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'laundry_saved_credit_searches_edited');
    perform public.bump_daily_stat(
      'laundry_saved_credit_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_laundry_saved_credit_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_laundry_saved_credit_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_laundry_saved_credit_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.laundry_saved_credit_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_credit_searches_deleted');
  perform public.bump_daily_stat(
    'laundry_saved_credit_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_laundry_saved_credit_search(uuid)
  from public, anon;
grant execute on function
  public.delete_laundry_saved_credit_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_laundry_saved_credit_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedCreditSearchesNow',
      (select count(*)
        from public.laundry_saved_credit_searches),
    'laundrySavedCreditSearchPeopleNow',
      (select count(distinct user_id)
        from public.laundry_saved_credit_searches),
    'laundrySavedCreditSearchesAdded',
      public.lifetime_stat(
        'laundry_saved_credit_searches_added'),
    'laundrySavedCreditSearchesAddedToday',
      public.daily_stat(
        'laundry_saved_credit_searches_added'),
    'laundrySavedCreditSearchesEdited',
      public.lifetime_stat(
        'laundry_saved_credit_searches_edited'),
    'laundrySavedCreditSearchesDeleted',
      public.lifetime_stat(
        'laundry_saved_credit_searches_deleted'),
    'laundrySavedCreditSearchViews',
      public.lifetime_stat(
        'laundry_saved_credit_searches_views'),
    'laundrySavedCreditSearchViewsToday',
      public.daily_stat(
        'laundry_saved_credit_searches_views'));
end;
$$;
revoke all on function
  public.admin_laundry_saved_credit_search_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_saved_credit_search_stats()
  to authenticated;

create or replace function
  public.mess_saved_coupon_search_meal_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_saved_coupon_searches_enabled()
    and public
      .mess_saved_coupon_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'mess_saved_coupon_searches_meal_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.mess_saved_coupon_search_meal_filter_enabled()
  from public, anon, authenticated;

-- Mess saved coupon searches read gains the
-- meal filter toggle state (v669 SMALL);
-- otherwise the v668 read is unchanged.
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
    'mealFilterEnabled', public
      .mess_saved_coupon_search_meal_filter_enabled(),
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


-- Count a meal-filter use; never which meal type.
create or replace function
  public.record_mess_saved_coupon_search_meal_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .mess_saved_coupon_search_meal_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_saved_coupon_search_meal_filter_uses');
  perform public.bump_daily_stat(
    'mess_saved_coupon_search_meal_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_mess_saved_coupon_search_meal_filter()
  from public, anon;
grant execute on function
  public.record_mess_saved_coupon_search_meal_filter()
  to authenticated;

create or replace function
  public.admin_mess_saved_coupon_search_meal_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messSavedCouponSearchMealFilterUses',
      public.lifetime_stat(
        'mess_saved_coupon_search_meal_filter_uses'),
    'messSavedCouponSearchMealFilterUsesToday',
      public.daily_stat(
        'mess_saved_coupon_search_meal_filter_uses'));
end;
$$;
revoke all on function
  public.admin_mess_saved_coupon_search_meal_filter_stats()
  from public, anon;
grant execute on function
  public.admin_mess_saved_coupon_search_meal_filter_stats()
  to authenticated;
