-- Split subscription tracker (v626 BIG) +
-- People emergency contacts primary-only filter
-- (v626 SMALL). Tracker: a signed-in person keeps
-- their own subscriptions only, never public
-- (name, amount as integer paise, central cycle,
-- next renewal date, category from the central
-- Split categories, central status), edits or
-- deletes their own. Own-only; no reminders, no
-- payment action, no public aggregate counts.
-- Filter: plain Primary only toggle over your own
-- emergency contacts, composing with search and
-- relation; only a count of uses is recorded.
-- Lifetime counters only grow. Bounds mirror
-- SPLIT.subscriptions / SPLIT.budgets.categories
-- and PEOPLE.emergencyContacts.primaryFilter.

insert into public.site_settings (key, value) values
  ('split_subscriptions_enabled', 'true'),
  ('people_emergency_primary_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_subscriptions_added', 0),
  ('split_subscriptions_edited', 0),
  ('split_subscriptions_deleted', 0),
  ('split_subscription_views', 0),
  ('people_emergency_primary_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  name text not null
    check (char_length(btrim(name)) between 1 and 80),
  amount_paise bigint not null
    check (amount_paise between 1 and 100000000),
  cycle text not null
    check (cycle in ('weekly', 'monthly',
      'quarterly', 'yearly')),
  renewal_date date not null,
  category text not null
    check (category in ('Food', 'Travel', 'Groceries',
      'Entertainment', 'Shopping', 'Bills', 'Other')),
  status text not null
    check (status in ('active', 'paused', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_subscriptions_user_idx
  on public.split_subscriptions (user_id, status, category);

alter table public.split_subscriptions
  enable row level security;
revoke all on public.split_subscriptions
  from public, anon;
revoke all on public.split_subscriptions
  from authenticated;
grant select on public.split_subscriptions
  to authenticated;
drop policy if exists "Own subscriptions only"
  on public.split_subscriptions;
create policy "Own subscriptions only"
  on public.split_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'split_subscriptions') then
    alter publication supabase_realtime
      add table public.split_subscriptions;
  end if;
end $$;

create or replace function
  public.split_subscriptions_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_subscriptions_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_subscriptions_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_emergency_primary_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_emergency_contacts_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_emergency_primary_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_emergency_primary_filter_enabled()
  from public, anon, authenticated;

-- Own subscriptions always (so deleting works
-- while off).
create or replace function
  public.my_split_subscriptions(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_subscriptions_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'split_subscription_views');
    perform public.bump_daily_stat(
      'split_subscription_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'amountPaise', s.amount_paise,
          'cycle', s.cycle,
          'renewalDate', s.renewal_date,
          'category', s.category,
          'status', s.status,
          'createdAt', s.created_at)
        order by s.renewal_date, s.name)
      from public.split_subscriptions s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_subscriptions(boolean)
  from public, anon;
grant execute on function
  public.my_split_subscriptions(boolean)
  to authenticated;

-- Add or edit an own subscription.
create or replace function
  public.save_split_subscription(
    p_id uuid, p_name text, p_amount_paise bigint,
    p_cycle text, p_renewal_date date,
    p_category text, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.split_subscriptions_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 80
     or p_amount_paise is null
     or p_amount_paise not between 1 and 100000000
     or p_cycle is null
     or p_cycle not in ('weekly', 'monthly',
       'quarterly', 'yearly')
     or p_renewal_date is null
     or p_category is null
     or p_category not in ('Food', 'Travel',
       'Groceries', 'Entertainment', 'Shopping',
       'Bills', 'Other')
     or p_status is null
     or p_status not in ('active', 'paused',
       'cancelled')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null and not exists (
      select 1 from public.split_subscriptions
      where id = p_id and user_id = v_me) then
    raise exception 'Own subscriptions only';
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_subscriptions
        where user_id = v_me) >= 50 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.split_subscriptions (
      user_id, name, amount_paise, cycle,
      renewal_date, category, status)
    values (v_me, v_name, p_amount_paise, p_cycle,
      p_renewal_date, p_category, p_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_subscriptions_added');
    perform public.bump_daily_stat(
      'split_subscriptions_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.split_subscriptions
  set name = v_name, amount_paise = p_amount_paise,
      cycle = p_cycle, renewal_date = p_renewal_date,
      category = p_category, status = p_status,
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'split_subscriptions_edited');
  perform public.bump_daily_stat(
    'split_subscriptions_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_subscription(
    uuid, text, bigint, text, date, text, text)
  from public, anon;
grant execute on function
  public.save_split_subscription(
    uuid, text, bigint, text, date, text, text)
  to authenticated;

-- Deleting your own subscription still works
-- while off.
create or replace function
  public.delete_split_subscription(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_subscriptions
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own subscriptions only';
  end if;
  perform public.bump_lifetime_stat(
    'split_subscriptions_deleted');
  perform public.bump_daily_stat(
    'split_subscriptions_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_subscription(uuid)
  from public, anon;
grant execute on function
  public.delete_split_subscription(uuid)
  to authenticated;

-- Count-only stats; never any subscription detail.
create or replace function
  public.admin_split_subscription_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSubscriptionsNow', (select count(*)
      from public.split_subscriptions),
    'splitSubscriptionPeopleNow',
      (select count(distinct user_id)
        from public.split_subscriptions),
    'splitSubscriptionsActiveNow', (select count(*)
      from public.split_subscriptions
      where status = 'active'),
    'splitSubscriptionsPausedNow', (select count(*)
      from public.split_subscriptions
      where status = 'paused'),
    'splitSubscriptionsCancelledNow', (select count(*)
      from public.split_subscriptions
      where status = 'cancelled'),
    'splitSubscriptionsAdded', public.lifetime_stat(
      'split_subscriptions_added'),
    'splitSubscriptionsAddedToday',
      public.daily_stat('split_subscriptions_added'),
    'splitSubscriptionsEdited', public.lifetime_stat(
      'split_subscriptions_edited'),
    'splitSubscriptionsDeleted', public.lifetime_stat(
      'split_subscriptions_deleted'),
    'splitSubscriptionViews', public.lifetime_stat(
      'split_subscription_views'),
    'splitSubscriptionViewsToday',
      public.daily_stat('split_subscription_views'));
end;
$$;
revoke all on function
  public.admin_split_subscription_stats()
  from public, anon;
grant execute on function
  public.admin_split_subscription_stats()
  to authenticated;

-- Emergency contacts read gains the primary-filter
-- toggle state (v626 SMALL); otherwise the v625
-- read is unchanged.
create or replace function
  public.my_people_emergency_contacts(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_emergency_contacts_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'people_emergency_contact_views');
    perform public.bump_daily_stat(
      'people_emergency_contact_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'primaryFilterEnabled',
      public.people_emergency_primary_filter_enabled(),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'relation', c.relation,
          'phone', c.phone,
          'note', c.note,
          'isPrimary', c.is_primary,
          'createdAt', c.created_at)
        order by c.is_primary desc, c.name)
      from public.people_emergency_contacts c
      where c.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_emergency_contacts(boolean)
  from public, anon;
grant execute on function
  public.my_people_emergency_contacts(boolean)
  to authenticated;

-- Count one primary-filter use; never any detail.
create or replace function
  public.record_people_emergency_primary_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.people_emergency_primary_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_emergency_primary_filter_uses');
  perform public.bump_daily_stat(
    'people_emergency_primary_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_emergency_primary_filter()
  from public, anon;
grant execute on function
  public.record_people_emergency_primary_filter()
  to authenticated;

create or replace function
  public.admin_people_emergency_primary_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleEmergencyPrimaryFilterUses',
      public.lifetime_stat(
        'people_emergency_primary_filter_uses'),
    'peopleEmergencyPrimaryFilterUsesToday',
      public.daily_stat(
        'people_emergency_primary_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_emergency_primary_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_emergency_primary_filter_stats()
  to authenticated;
