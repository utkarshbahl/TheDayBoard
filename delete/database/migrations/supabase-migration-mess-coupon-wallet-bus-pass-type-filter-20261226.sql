-- Mess coupon wallet (v620 BIG) + Bus pass type
-- filter (v620 SMALL).
-- Wallet: a signed-in person keeps their own mess
-- coupons (name, central meal type, expiry date,
-- coupons total and left, note), uses a coupon to
-- count left down with a use history, and edits or
-- deletes their own. Own-only; no public aggregate
-- counts. Filter: plain All plus the central pass
-- types present in your own passes, composing with
-- search and status; only a count of uses is
-- recorded. Lifetime counters only grow. Bounds
-- mirror MESS_MENU.couponWallet and
-- BUS.passTracker.typeFilter.

insert into public.site_settings (key, value) values
  ('mess_coupon_wallet_enabled', 'true'),
  ('bus_pass_type_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('mess_coupon_added', 0),
  ('mess_coupon_edited', 0),
  ('mess_coupon_deleted', 0),
  ('mess_coupon_used', 0),
  ('mess_coupon_views', 0),
  ('bus_pass_type_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.mess_coupons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  meal_type text not null
    check (meal_type in ('any', 'breakfast', 'lunch',
      'snacks', 'dinner')),
  expiry_date date not null,
  total integer not null
    check (total between 1 and 10000),
  left_count integer not null
    check (left_count between 0 and 10000),
  note text not null default ''
    check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (left_count <= total)
);
create index if not exists mess_coupons_user_idx
  on public.mess_coupons (user_id, expiry_date);

create table if not exists public.mess_coupon_uses (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null
    references public.mess_coupons (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  used_on date not null
    default ((now() at time zone 'Asia/Kolkata')::date),
  created_at timestamptz not null default now()
);
create index if not exists mess_coupon_uses_coupon_idx
  on public.mess_coupon_uses (coupon_id, used_on desc);

alter table public.mess_coupons enable row level security;
revoke all on public.mess_coupons from public, anon;
revoke all on public.mess_coupons from authenticated;
grant select on public.mess_coupons to authenticated;
drop policy if exists "Own mess coupons only"
  on public.mess_coupons;
create policy "Own mess coupons only"
  on public.mess_coupons
  for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.mess_coupon_uses
  enable row level security;
revoke all on public.mess_coupon_uses from public, anon;
revoke all on public.mess_coupon_uses from authenticated;
grant select on public.mess_coupon_uses to authenticated;
drop policy if exists "Own mess coupon uses only"
  on public.mess_coupon_uses;
create policy "Own mess coupon uses only"
  on public.mess_coupon_uses
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'mess_coupons') then
    alter publication supabase_realtime
      add table public.mess_coupons;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'mess_coupon_uses') then
    alter publication supabase_realtime
      add table public.mess_coupon_uses;
  end if;
end $$;

create or replace function
  public.mess_coupon_wallet_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'mess_coupon_wallet_enabled'
      and value = 'false');
$$;
revoke all on function public.mess_coupon_wallet_enabled()
  from public, anon, authenticated;

create or replace function
  public.bus_pass_type_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_pass_tracker_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'bus_pass_type_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.bus_pass_type_filter_enabled()
  from public, anon, authenticated;

-- Own coupons always (so deleting works while off),
-- with use history.
create or replace function public.my_mess_coupons(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.mess_coupon_wallet_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat('mess_coupon_views');
    perform public.bump_daily_stat('mess_coupon_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'coupons', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'mealType', c.meal_type,
          'expiryDate', c.expiry_date,
          'total', c.total,
          'left', c.left_count,
          'note', c.note,
          'createdAt', c.created_at,
          'uses', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', u.id,
                'usedOn', u.used_on)
              order by u.used_on desc,
                u.created_at desc)
            from public.mess_coupon_uses u
            where u.coupon_id = c.id and u.user_id = v_me),
            '[]'::jsonb))
        order by c.expiry_date, c.name)
      from public.mess_coupons c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_mess_coupons(boolean)
  from public, anon;
grant execute on function public.my_mess_coupons(boolean)
  to authenticated;

-- Add or edit an own coupon.
create or replace function public.save_mess_coupon(
  p_id uuid, p_name text, p_meal_type text,
  p_expiry_date date, p_total integer,
  p_left integer, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.mess_coupon_wallet_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_name is null
     or char_length(btrim(p_name)) not between 1 and 80
     or p_meal_type is null
     or p_meal_type not in ('any', 'breakfast', 'lunch',
       'snacks', 'dinner')
     or p_expiry_date is null
     or p_expiry_date < v_today - interval '5 years'
     or p_expiry_date > v_today + interval '5 years'
     or p_total is null
     or p_total not between 1 and 10000
     or (p_left is not null
       and p_left not between 0 and 10000)
     or (p_left is not null and p_left > p_total)
     or char_length(coalesce(p_note, '')) > 200
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*) from public.mess_coupons
        where user_id = v_me) >= 50 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.mess_coupons (
      user_id, name, meal_type, expiry_date, total,
      left_count, note)
    values (v_me, btrim(p_name), p_meal_type,
      p_expiry_date, p_total,
      coalesce(p_left, p_total), coalesce(p_note, ''))
    returning id into v_id;
    perform public.bump_lifetime_stat('mess_coupon_added');
    perform public.bump_daily_stat('mess_coupon_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.mess_coupons
  set name = btrim(p_name), meal_type = p_meal_type,
      expiry_date = p_expiry_date, total = p_total,
      left_count = coalesce(p_left, p_total),
      note = coalesce(p_note, ''),
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own mess coupons only';
  end if;
  perform public.bump_lifetime_stat('mess_coupon_edited');
  perform public.bump_daily_stat('mess_coupon_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_mess_coupon(
  uuid, text, text, date, integer, integer, text)
  from public, anon;
grant execute on function public.save_mess_coupon(
  uuid, text, text, date, integer, integer, text)
  to authenticated;

-- Use one own coupon: left counts down; expired or
-- used-up coupons refuse.
create or replace function public.use_mess_coupon(
  p_coupon_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_coupon public.mess_coupons%rowtype;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.mess_coupon_wallet_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_coupon from public.mess_coupons
  where id = p_coupon_id and user_id = v_me
  for update;
  if not found then
    raise exception 'Own mess coupons only';
  end if;
  if v_coupon.expiry_date < v_today
     or v_coupon.left_count <= 0 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.mess_coupon_uses (coupon_id, user_id)
  values (p_coupon_id, v_me);
  update public.mess_coupons
  set left_count = left_count - 1, updated_at = now()
  where id = p_coupon_id and user_id = v_me;
  perform public.bump_lifetime_stat('mess_coupon_used');
  perform public.bump_daily_stat('mess_coupon_used');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.use_mess_coupon(uuid)
  from public, anon;
grant execute on function public.use_mess_coupon(uuid)
  to authenticated;

-- Deleting your own coupon still works while off.
create or replace function public.delete_mess_coupon(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.mess_coupons
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own mess coupons only';
  end if;
  perform public.bump_lifetime_stat('mess_coupon_deleted');
  perform public.bump_daily_stat('mess_coupon_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_mess_coupon(uuid)
  from public, anon;
grant execute on function public.delete_mess_coupon(uuid)
  to authenticated;

create or replace function public.admin_mess_coupon_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messCouponsNow', (select count(*)
      from public.mess_coupons),
    'messCouponPeopleNow', (select count(distinct user_id)
      from public.mess_coupons),
    'messCouponsActiveNow', (select count(*)
      from public.mess_coupons
      where expiry_date >= v_today and left_count > 0),
    'messCouponsExpiredNow', (select count(*)
      from public.mess_coupons
      where expiry_date < v_today),
    'messCouponsAdded',
      public.lifetime_stat('mess_coupon_added'),
    'messCouponsAddedToday',
      public.daily_stat('mess_coupon_added'),
    'messCouponsEdited',
      public.lifetime_stat('mess_coupon_edited'),
    'messCouponsDeleted',
      public.lifetime_stat('mess_coupon_deleted'),
    'messCouponsUsed',
      public.lifetime_stat('mess_coupon_used'),
    'messCouponsUsedToday',
      public.daily_stat('mess_coupon_used'),
    'messCouponViews',
      public.lifetime_stat('mess_coupon_views'),
    'messCouponViewsToday',
      public.daily_stat('mess_coupon_views'));
end;
$$;
revoke all on function public.admin_mess_coupon_stats()
  from public, anon;
grant execute on function public.admin_mess_coupon_stats()
  to authenticated;

-- Bus pass read gains the type-filter toggle state
-- (v620 SMALL); otherwise the v619 read is unchanged.
create or replace function public.my_bus_passes(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.bus_pass_tracker_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat('bus_pass_views');
    perform public.bump_daily_stat('bus_pass_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'typeFilterEnabled',
      public.bus_pass_type_filter_enabled(),
    'stops', to_jsonb(public.bus_ride_buddy_stops()),
    'passes', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'passType', p.pass_type,
          'from', p.from_stop,
          'to', p.to_stop,
          'startDate', p.start_date,
          'expiryDate', p.expiry_date,
          'tripsTotal', p.trips_total,
          'tripsLeft', p.trips_left,
          'note', p.note,
          'createdAt', p.created_at,
          'trips', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', t.id,
                'takenOn', t.taken_on)
              order by t.taken_on desc,
                t.created_at desc)
            from public.bus_pass_trips t
            where t.pass_id = p.id and t.user_id = v_me),
            '[]'::jsonb))
        order by p.expiry_date, p.name)
      from public.bus_passes p
      where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_passes(boolean)
  from public, anon;
grant execute on function public.my_bus_passes(boolean)
  to authenticated;

-- Count one type-filter use; never any detail.
create or replace function
  public.record_bus_pass_type_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.bus_pass_type_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_pass_type_filter_uses');
  perform public.bump_daily_stat(
    'bus_pass_type_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_pass_type_filter()
  from public, anon;
grant execute on function
  public.record_bus_pass_type_filter()
  to authenticated;

create or replace function
  public.admin_bus_pass_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busPassTypeFilterUses', public.lifetime_stat(
      'bus_pass_type_filter_uses'),
    'busPassTypeFilterUsesToday', public.daily_stat(
      'bus_pass_type_filter_uses'));
end;
$$;
revoke all on function
  public.admin_bus_pass_type_filter_stats()
  from public, anon;
grant execute on function
  public.admin_bus_pass_type_filter_stats()
  to authenticated;
