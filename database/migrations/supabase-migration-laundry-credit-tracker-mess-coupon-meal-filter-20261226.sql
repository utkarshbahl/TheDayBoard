-- Laundry credit tracker (v621 BIG) + Mess coupon
-- meal-type filter (v621 SMALL).
-- Tracker: a signed-in person keeps their own
-- laundry credits (name, central wash type, expiry
-- date, credits total and left, note), uses a
-- credit to count left down with a use history,
-- and edits or deletes their own. Own-only; no
-- public aggregate counts and no alerts. Filter:
-- plain All plus the central meal types present in
-- your own coupons, composing with search and
-- status; only a count of uses is recorded.
-- Lifetime counters only grow. Bounds mirror
-- LAUNDRY.creditTracker and
-- MESS_MENU.couponWallet.mealFilter.

insert into public.site_settings (key, value) values
  ('laundry_credit_tracker_enabled', 'true'),
  ('mess_coupon_meal_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('laundry_credit_added', 0),
  ('laundry_credit_edited', 0),
  ('laundry_credit_deleted', 0),
  ('laundry_credit_used', 0),
  ('laundry_credit_views', 0),
  ('mess_coupon_meal_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.laundry_credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  wash_type text not null
    check (wash_type in ('any', 'regular', 'whites',
      'delicates', 'heavy', 'ironing',
      'dry_clean')),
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
create index if not exists laundry_credits_user_idx
  on public.laundry_credits (user_id, expiry_date);

create table if not exists public.laundry_credit_uses (
  id uuid primary key default gen_random_uuid(),
  credit_id uuid not null
    references public.laundry_credits (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  used_on date not null
    default ((now() at time zone 'Asia/Kolkata')::date),
  created_at timestamptz not null default now()
);
create index if not exists laundry_credit_uses_credit_idx
  on public.laundry_credit_uses (credit_id, used_on desc);

alter table public.laundry_credits enable row level security;
revoke all on public.laundry_credits from public, anon;
revoke all on public.laundry_credits from authenticated;
grant select on public.laundry_credits to authenticated;
drop policy if exists "Own laundry credits only"
  on public.laundry_credits;
create policy "Own laundry credits only"
  on public.laundry_credits
  for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.laundry_credit_uses
  enable row level security;
revoke all on public.laundry_credit_uses from public, anon;
revoke all on public.laundry_credit_uses from authenticated;
grant select on public.laundry_credit_uses to authenticated;
drop policy if exists "Own laundry credit uses only"
  on public.laundry_credit_uses;
create policy "Own laundry credit uses only"
  on public.laundry_credit_uses
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'laundry_credits') then
    alter publication supabase_realtime
      add table public.laundry_credits;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'laundry_credit_uses') then
    alter publication supabase_realtime
      add table public.laundry_credit_uses;
  end if;
end $$;

create or replace function
  public.laundry_credit_tracker_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'laundry_credit_tracker_enabled'
      and value = 'false');
$$;
revoke all on function public.laundry_credit_tracker_enabled()
  from public, anon, authenticated;

create or replace function
  public.mess_coupon_meal_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_coupon_wallet_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'mess_coupon_meal_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.mess_coupon_meal_filter_enabled()
  from public, anon, authenticated;

-- Own credits always (so deleting works while off),
-- with use history.
create or replace function public.my_laundry_credits(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.laundry_credit_tracker_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat('laundry_credit_views');
    perform public.bump_daily_stat('laundry_credit_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'washType', c.wash_type,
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
            from public.laundry_credit_uses u
            where u.credit_id = c.id and u.user_id = v_me),
            '[]'::jsonb))
        order by c.expiry_date, c.name)
      from public.laundry_credits c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_laundry_credits(boolean)
  from public, anon;
grant execute on function public.my_laundry_credits(boolean)
  to authenticated;

-- Add or edit an own credit.
create or replace function public.save_laundry_credit(
  p_id uuid, p_name text, p_wash_type text,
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
  if not public.laundry_credit_tracker_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_name is null
     or char_length(btrim(p_name)) not between 1 and 80
     or p_wash_type is null
     or p_wash_type not in ('any', 'regular', 'whites',
       'delicates', 'heavy', 'ironing',
       'dry_clean')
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
    if (select count(*) from public.laundry_credits
        where user_id = v_me) >= 50 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.laundry_credits (
      user_id, name, wash_type, expiry_date, total,
      left_count, note)
    values (v_me, btrim(p_name), p_wash_type,
      p_expiry_date, p_total,
      coalesce(p_left, p_total), coalesce(p_note, ''))
    returning id into v_id;
    perform public.bump_lifetime_stat('laundry_credit_added');
    perform public.bump_daily_stat('laundry_credit_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.laundry_credits
  set name = btrim(p_name), wash_type = p_wash_type,
      expiry_date = p_expiry_date, total = p_total,
      left_count = coalesce(p_left, p_total),
      note = coalesce(p_note, ''),
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own laundry credits only';
  end if;
  perform public.bump_lifetime_stat('laundry_credit_edited');
  perform public.bump_daily_stat('laundry_credit_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_laundry_credit(
  uuid, text, text, date, integer, integer, text)
  from public, anon;
grant execute on function public.save_laundry_credit(
  uuid, text, text, date, integer, integer, text)
  to authenticated;

-- Use one own credit: left counts down; expired or
-- used-up credits refuse.
create or replace function public.use_laundry_credit(
  p_credit_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_credit public.laundry_credits%rowtype;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.laundry_credit_tracker_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_credit from public.laundry_credits
  where id = p_credit_id and user_id = v_me
  for update;
  if not found then
    raise exception 'Own laundry credits only';
  end if;
  if v_credit.expiry_date < v_today
     or v_credit.left_count <= 0 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.laundry_credit_uses (credit_id, user_id)
  values (p_credit_id, v_me);
  update public.laundry_credits
  set left_count = left_count - 1, updated_at = now()
  where id = p_credit_id and user_id = v_me;
  perform public.bump_lifetime_stat('laundry_credit_used');
  perform public.bump_daily_stat('laundry_credit_used');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.use_laundry_credit(uuid)
  from public, anon;
grant execute on function public.use_laundry_credit(uuid)
  to authenticated;

-- Deleting your own credit still works while off.
create or replace function public.delete_laundry_credit(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.laundry_credits
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own laundry credits only';
  end if;
  perform public.bump_lifetime_stat('laundry_credit_deleted');
  perform public.bump_daily_stat('laundry_credit_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_laundry_credit(uuid)
  from public, anon;
grant execute on function public.delete_laundry_credit(uuid)
  to authenticated;

create or replace function public.admin_laundry_credit_stats()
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
    'laundryCreditsNow', (select count(*)
      from public.laundry_credits),
    'laundryCreditPeopleNow', (select count(distinct user_id)
      from public.laundry_credits),
    'laundryCreditsActiveNow', (select count(*)
      from public.laundry_credits
      where expiry_date >= v_today and left_count > 0),
    'laundryCreditsExpiredNow', (select count(*)
      from public.laundry_credits
      where expiry_date < v_today),
    'laundryCreditsAdded',
      public.lifetime_stat('laundry_credit_added'),
    'laundryCreditsAddedToday',
      public.daily_stat('laundry_credit_added'),
    'laundryCreditsEdited',
      public.lifetime_stat('laundry_credit_edited'),
    'laundryCreditsDeleted',
      public.lifetime_stat('laundry_credit_deleted'),
    'laundryCreditsUsed',
      public.lifetime_stat('laundry_credit_used'),
    'laundryCreditsUsedToday',
      public.daily_stat('laundry_credit_used'),
    'laundryCreditViews',
      public.lifetime_stat('laundry_credit_views'),
    'laundryCreditViewsToday',
      public.daily_stat('laundry_credit_views'));
end;
$$;
revoke all on function public.admin_laundry_credit_stats()
  from public, anon;
grant execute on function public.admin_laundry_credit_stats()
  to authenticated;

-- Mess coupon read gains the meal-filter toggle
-- state (v621 SMALL); otherwise the v620 read is
-- unchanged.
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
    'mealFilterEnabled',
      public.mess_coupon_meal_filter_enabled(),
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

-- Count one meal-filter use; never any detail.
create or replace function
  public.record_mess_coupon_meal_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.mess_coupon_meal_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_coupon_meal_filter_uses');
  perform public.bump_daily_stat(
    'mess_coupon_meal_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_mess_coupon_meal_filter()
  from public, anon;
grant execute on function
  public.record_mess_coupon_meal_filter()
  to authenticated;

create or replace function
  public.admin_mess_coupon_meal_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'messCouponMealFilterUses', public.lifetime_stat(
      'mess_coupon_meal_filter_uses'),
    'messCouponMealFilterUsesToday', public.daily_stat(
      'mess_coupon_meal_filter_uses'));
end;
$$;
revoke all on function
  public.admin_mess_coupon_meal_filter_stats()
  from public, anon;
grant execute on function
  public.admin_mess_coupon_meal_filter_stats()
  to authenticated;
