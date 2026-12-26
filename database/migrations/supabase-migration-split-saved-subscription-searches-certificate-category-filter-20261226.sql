-- Split saved subscription searches (v673
-- BIG) + Academics saved certificate search
-- category filter (v673 SMALL). Saved
-- subscription searches: a signed-in person
-- keeps their own searches only (a keyword plus
-- an optional central cycle and/or category);
-- the line naming their own subscriptions that
-- match (keyword in name or category) is worked
-- out on open on the server from their own
-- subscriptions only -- name, amount in integer
-- paise, cycle, category, status and next
-- renewal as the tracker shows them -- nothing
-- about a match is stored and no alerts are
-- sent. Category filter: plain All plus each
-- central category present in your own saved
-- certificate searches (any-category searches
-- only under All), composing with the
-- own-search text; only a count of uses is
-- recorded, never which category. Lifetime
-- counters only grow. Bounds mirror
-- SPLIT.savedSubscriptionSearches (cycles in
-- SPLIT.subscriptions, categories in
-- SPLIT.budgets.categories) and
-- ACADEMICS.savedCertificateSearches
-- .categoryFilter.

insert into public.site_settings (key, value) values
  ('split_saved_subscription_searches_enabled',
    'true'),
  ('academics_saved_certificate_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_subscription_searches_added', 0),
  ('split_saved_subscription_searches_edited', 0),
  ('split_saved_subscription_searches_deleted', 0),
  ('split_saved_subscription_searches_views', 0),
  ('academics_saved_certificate_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_subscription_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  cycle text not null default ''
    check (cycle in ('', 'weekly', 'monthly',
      'quarterly', 'yearly')),
  category text not null default ''
    check (category in ('', 'Food', 'Travel',
      'Groceries', 'Entertainment', 'Shopping',
      'Bills', 'Other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_subscription_searches_user_idx
  on public.split_saved_subscription_searches
  (user_id, created_at desc);

alter table public.split_saved_subscription_searches
  enable row level security;
revoke all on public.split_saved_subscription_searches
  from public, anon;
revoke all on public.split_saved_subscription_searches
  from authenticated;
grant select on public.split_saved_subscription_searches
  to authenticated;
drop policy if exists
  "Own split saved subscription searches only"
  on public.split_saved_subscription_searches;
create policy
  "Own split saved subscription searches only"
  on public.split_saved_subscription_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_subscription_searches')
  then
    alter publication supabase_realtime add table
      public.split_saved_subscription_searches;
  end if;
end $$;

create or replace function
  public.split_saved_subscription_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'split_saved_subscription_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_subscription_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_saved_subscription_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_subscriptions_enabled();
$$;
revoke all on function
  public.split_saved_subscription_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- subscriptions, by name, amount, cycle,
-- category, status and next renewal. None while
-- off or while the tracker is off.
create or replace function
  public.my_split_saved_subscription_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_subscription_searches_enabled();
  v_parent boolean := public
    .split_saved_subscription_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_subscription_searches_views');
    perform public.bump_daily_stat(
      'split_saved_subscription_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'cycle', s.cycle,
          'category', s.category,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', t.name,
                  'amountPaise', t.amount_paise,
                  'cycle', t.cycle,
                  'category', t.category,
                  'status', t.status,
                  'renewalDate', t.renewal_date)
                order by t.renewal_date, t.name)
              from public.split_subscriptions t
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where t.user_id = v_me
                and (s.cycle = ''
                  or t.cycle = s.cycle)
                and (s.category = ''
                  or t.category = s.category)
                and (
                  lower(t.name) like
                    '%' || k.kw || '%'
                  or lower(t.category) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.split_saved_subscription_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_subscription_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_subscription_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_split_saved_subscription_search(
    p_id uuid,
    p_keyword text,
    p_cycle text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_cycle text := btrim(coalesce(p_cycle, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .split_saved_subscription_searches_enabled()
      or not public
        .split_saved_subscription_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_cycle not in ('', 'weekly', 'monthly',
        'quarterly', 'yearly')
      or v_category not in ('', 'Food', 'Travel',
        'Groceries', 'Entertainment', 'Shopping',
        'Bills', 'Other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_subscription_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.split_saved_subscription_searches (
        user_id, keyword, cycle, category)
    values (v_me, v_keyword, v_cycle, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_subscription_searches_added');
    perform public.bump_daily_stat(
      'split_saved_subscription_searches_added');
  else
    update public.split_saved_subscription_searches
    set keyword = v_keyword,
        cycle = v_cycle,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_subscription_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_subscription_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_subscription_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_subscription_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_split_saved_subscription_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_subscription_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_subscription_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_subscription_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_subscription_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_subscription_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_subscription_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedSubscriptionSearchesNow',
      (select count(*)
        from public.split_saved_subscription_searches),
    'splitSavedSubscriptionSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_subscription_searches),
    'splitSavedSubscriptionSearchesAdded',
      public.lifetime_stat(
        'split_saved_subscription_searches_added'),
    'splitSavedSubscriptionSearchesAddedToday',
      public.daily_stat(
        'split_saved_subscription_searches_added'),
    'splitSavedSubscriptionSearchesEdited',
      public.lifetime_stat(
        'split_saved_subscription_searches_edited'),
    'splitSavedSubscriptionSearchesDeleted',
      public.lifetime_stat(
        'split_saved_subscription_searches_deleted'),
    'splitSavedSubscriptionSearchViews',
      public.lifetime_stat(
        'split_saved_subscription_searches_views'),
    'splitSavedSubscriptionSearchViewsToday',
      public.daily_stat(
        'split_saved_subscription_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_subscription_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_subscription_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_certificate_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_certificate_searches_enabled()
    and public
      .academics_saved_certificate_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_certificate_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_certificate_search_category_filter_enabled()
  from public, anon, authenticated;

-- Academics saved certificate searches read
-- gains the category filter toggle state (v673
-- SMALL); otherwise the v672 read is unchanged.
create or replace function
  public.my_academics_saved_certificate_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_certificate_searches_enabled();
  v_parent boolean := public
    .academics_saved_certificate_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_certificate_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_certificate_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .academics_saved_certificate_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', c.title,
                  'issuer', c.issuer,
                  'category', c.category,
                  'expiryDate', c.expiry_date,
                  'status', case
                    when c.expiry_date is null
                      then 'active'
                    when c.expiry_date < v_today
                      then 'expired'
                    when c.expiry_date <= v_today + 30
                      then 'expiring'
                    else 'active' end)
                order by c.title, c.issuer)
              from public.academics_certificates c
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where c.user_id = v_me
                and (s.category = ''
                  or c.category = s.category)
                and (
                  lower(c.title) like
                    '%' || k.kw || '%'
                  or lower(c.issuer) like
                    '%' || k.kw || '%'
                  or lower(c.category) like
                    '%' || k.kw || '%'
                  or lower(case c.category
                       when 'course' then 'Course'
                       when 'hackathon' then 'Hackathon'
                       when 'internship'
                         then 'Internship'
                       when 'workshop' then 'Workshop'
                       when 'competition'
                         then 'Competition'
                       when 'achievement'
                         then 'Achievement'
                       else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_certificate_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_certificate_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_certificate_searches(boolean)
  to authenticated;

-- Count a category-filter use; never which
-- category.
create or replace function
  public.record_academics_saved_certificate_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_certificate_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_certificate_search_category_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_certificate_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_certificate_search_category_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_certificate_search_category_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_certificate_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedCertificateSearchCategoryFilterUses',
      public.lifetime_stat(
        'academics_saved_certificate_search_category_filter_uses'),
    'academicsSavedCertificateSearchCategoryFilterUsesToday',
      public.daily_stat(
        'academics_saved_certificate_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_certificate_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_certificate_search_category_filter_stats()
  to authenticated;
