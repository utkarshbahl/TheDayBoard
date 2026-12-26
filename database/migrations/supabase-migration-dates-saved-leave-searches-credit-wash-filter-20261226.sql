-- Dates saved leave searches (v670 BIG)
-- + Laundry saved credit search wash filter
-- (v670 SMALL). Saved leave searches: a
-- signed-in person keeps their own searches only
-- (a keyword plus an optional central leave
-- reason and/or status); the line naming their
-- own leave entries that match (keyword in
-- title, reason or destination) is worked out
-- on open on the server from their own leave
-- only -- title, from/to dates, reason, status
-- and destination as the planner shows them,
-- never notes -- nothing about a match is
-- stored and no reminders are sent. Wash
-- filter: plain All plus each central wash type
-- present in your own saved credit searches
-- (any-wash searches only under All), composing
-- with the own-search text; only a count of
-- uses is recorded, never which wash type.
-- Lifetime counters only grow. Bounds mirror
-- DATES.savedLeaveSearches (reasons/statuses
-- central in DATES.leavePlanner) and
-- LAUNDRY.savedCreditSearches.washFilter.

insert into public.site_settings (key, value) values
  ('dates_saved_leave_searches_enabled', 'true'),
  ('laundry_saved_credit_searches_wash_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('dates_saved_leave_searches_added', 0),
  ('dates_saved_leave_searches_edited', 0),
  ('dates_saved_leave_searches_deleted', 0),
  ('dates_saved_leave_searches_views', 0),
  ('laundry_saved_credit_search_wash_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.dates_saved_leave_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  reason text not null default ''
    check (reason in ('', 'home', 'family',
      'medical', 'personal', 'event', 'travel',
      'other')),
  status text not null default ''
    check (status in ('', 'planned', 'applied',
      'approved', 'taken', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  dates_saved_leave_searches_user_idx
  on public.dates_saved_leave_searches
  (user_id, created_at desc);

alter table public.dates_saved_leave_searches
  enable row level security;
revoke all on public.dates_saved_leave_searches
  from public, anon;
revoke all on public.dates_saved_leave_searches
  from authenticated;
grant select on public.dates_saved_leave_searches
  to authenticated;
drop policy if exists
  "Own dates saved leave searches only"
  on public.dates_saved_leave_searches;
create policy
  "Own dates saved leave searches only"
  on public.dates_saved_leave_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'dates_saved_leave_searches')
  then
    alter publication supabase_realtime add table
      public.dates_saved_leave_searches;
  end if;
end $$;

create or replace function
  public.dates_saved_leave_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_saved_leave_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.dates_saved_leave_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.dates_saved_leave_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_leave_planner_enabled();
$$;
revoke all on function
  public.dates_saved_leave_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- leave entries, by title, from/to dates,
-- reason, status and destination as the planner
-- shows them; never notes. None while off or
-- while the leave planner is off.
create or replace function
  public.my_dates_saved_leave_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.dates_saved_leave_searches_enabled();
  v_parent boolean :=
    public.dates_saved_leave_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'dates_saved_leave_searches_views');
    perform public.bump_daily_stat(
      'dates_saved_leave_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'reason', s.reason,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', p.title,
                  'fromDate', p.from_date,
                  'toDate', p.to_date,
                  'reason', p.reason,
                  'status', p.status,
                  'destination', p.destination)
                order by p.from_date, p.title)
              from public.dates_leave_plans p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.user_id = v_me
                and (s.reason = ''
                  or p.reason = s.reason)
                and (s.status = ''
                  or p.status = s.status)
                and (
                  lower(p.title) like
                    '%' || k.kw || '%'
                  or lower(p.destination) like
                    '%' || k.kw || '%'
                  or lower(p.reason) like
                    '%' || k.kw || '%'
                  or lower(case p.reason
                       when 'home' then 'Going home'
                       when 'family' then 'Family'
                       when 'medical' then 'Medical'
                       when 'personal' then 'Personal'
                       when 'event' then 'Event'
                       when 'travel' then 'Travel'
                       else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.dates_saved_leave_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_dates_saved_leave_searches(boolean)
  from public, anon;
grant execute on function
  public.my_dates_saved_leave_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
create or replace function
  public.save_dates_saved_leave_search(
    p_id uuid,
    p_keyword text,
    p_reason text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.dates_saved_leave_searches_enabled()
      or not public
        .dates_saved_leave_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_reason not in ('', 'home', 'family',
        'medical', 'personal', 'event', 'travel',
        'other')
      or v_status not in ('', 'planned', 'applied',
        'approved', 'taken', 'cancelled') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.dates_saved_leave_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.dates_saved_leave_searches (
      user_id, keyword, reason, status)
    values (v_me, v_keyword, v_reason, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'dates_saved_leave_searches_added');
    perform public.bump_daily_stat(
      'dates_saved_leave_searches_added');
  else
    update public.dates_saved_leave_searches
    set keyword = v_keyword,
        reason = v_reason,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'dates_saved_leave_searches_edited');
    perform public.bump_daily_stat(
      'dates_saved_leave_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_dates_saved_leave_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_dates_saved_leave_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_dates_saved_leave_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.dates_saved_leave_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_leave_searches_deleted');
  perform public.bump_daily_stat(
    'dates_saved_leave_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_dates_saved_leave_search(uuid)
  from public, anon;
grant execute on function
  public.delete_dates_saved_leave_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_dates_saved_leave_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedLeaveSearchesNow',
      (select count(*)
        from public.dates_saved_leave_searches),
    'datesSavedLeaveSearchPeopleNow',
      (select count(distinct user_id)
        from public.dates_saved_leave_searches),
    'datesSavedLeaveSearchesAdded',
      public.lifetime_stat(
        'dates_saved_leave_searches_added'),
    'datesSavedLeaveSearchesAddedToday',
      public.daily_stat(
        'dates_saved_leave_searches_added'),
    'datesSavedLeaveSearchesEdited',
      public.lifetime_stat(
        'dates_saved_leave_searches_edited'),
    'datesSavedLeaveSearchesDeleted',
      public.lifetime_stat(
        'dates_saved_leave_searches_deleted'),
    'datesSavedLeaveSearchViews',
      public.lifetime_stat(
        'dates_saved_leave_searches_views'),
    'datesSavedLeaveSearchViewsToday',
      public.daily_stat(
        'dates_saved_leave_searches_views'));
end;
$$;
revoke all on function
  public.admin_dates_saved_leave_search_stats()
  from public, anon;
grant execute on function
  public.admin_dates_saved_leave_search_stats()
  to authenticated;

create or replace function
  public.laundry_saved_credit_search_wash_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_saved_credit_searches_enabled()
    and public
      .laundry_saved_credit_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'laundry_saved_credit_searches_wash_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.laundry_saved_credit_search_wash_filter_enabled()
  from public, anon, authenticated;

-- Laundry saved credit searches read gains the
-- wash filter toggle state (v670 SMALL);
-- otherwise the v669 read is unchanged.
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
    'washFilterEnabled', public
      .laundry_saved_credit_search_wash_filter_enabled(),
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
                  '\', '\'), '%', '\%'),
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


-- Count a wash-filter use; never which wash type.
create or replace function
  public.record_laundry_saved_credit_search_wash_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .laundry_saved_credit_search_wash_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'laundry_saved_credit_search_wash_filter_uses');
  perform public.bump_daily_stat(
    'laundry_saved_credit_search_wash_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_laundry_saved_credit_search_wash_filter()
  from public, anon;
grant execute on function
  public.record_laundry_saved_credit_search_wash_filter()
  to authenticated;

create or replace function
  public.admin_laundry_saved_credit_search_wash_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySavedCreditSearchWashFilterUses',
      public.lifetime_stat(
        'laundry_saved_credit_search_wash_filter_uses'),
    'laundrySavedCreditSearchWashFilterUsesToday',
      public.daily_stat(
        'laundry_saved_credit_search_wash_filter_uses'));
end;
$$;
revoke all on function
  public.admin_laundry_saved_credit_search_wash_filter_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_saved_credit_search_wash_filter_stats()
  to authenticated;
