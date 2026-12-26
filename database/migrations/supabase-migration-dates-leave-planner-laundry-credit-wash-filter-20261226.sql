-- Dates leave planner (v622 BIG) + Laundry credit
-- wash-type filter (v622 SMALL).
-- Planner: a signed-in person plans their own
-- leave (title, from/to dates, central reason,
-- central status, destination, notes), edits or
-- deletes their own. Own-only; no public
-- aggregate counts and no reminders. Filter:
-- plain All plus the central wash types present
-- in your own credits, composing with search and
-- status; only a count of uses is recorded.
-- Lifetime counters only grow. Bounds mirror
-- DATES.leavePlanner and
-- LAUNDRY.creditTracker.washFilter.

insert into public.site_settings (key, value) values
  ('dates_leave_planner_enabled', 'true'),
  ('laundry_credit_wash_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('dates_leave_added', 0),
  ('dates_leave_edited', 0),
  ('dates_leave_deleted', 0),
  ('dates_leave_views', 0),
  ('laundry_credit_wash_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.dates_leave_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 80),
  from_date date not null,
  to_date date not null,
  reason text not null
    check (reason in ('home', 'family', 'medical',
      'personal', 'event', 'travel', 'other')),
  status text not null
    check (status in ('planned', 'applied',
      'approved', 'taken', 'cancelled')),
  destination text not null default ''
    check (char_length(destination) <= 80),
  notes text not null default ''
    check (char_length(notes) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (to_date >= from_date),
  check (to_date - from_date < 366)
);
create index if not exists dates_leave_plans_user_idx
  on public.dates_leave_plans (user_id, from_date);

alter table public.dates_leave_plans
  enable row level security;
revoke all on public.dates_leave_plans from public, anon;
revoke all on public.dates_leave_plans from authenticated;
grant select on public.dates_leave_plans to authenticated;
drop policy if exists "Own leave plans only"
  on public.dates_leave_plans;
create policy "Own leave plans only"
  on public.dates_leave_plans
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'dates_leave_plans') then
    alter publication supabase_realtime
      add table public.dates_leave_plans;
  end if;
end $$;

create or replace function
  public.dates_leave_planner_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_leave_planner_enabled'
      and value = 'false');
$$;
revoke all on function public.dates_leave_planner_enabled()
  from public, anon, authenticated;

create or replace function
  public.laundry_credit_wash_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_credit_tracker_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'laundry_credit_wash_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.laundry_credit_wash_filter_enabled()
  from public, anon, authenticated;

-- Own leave always (so deleting works while off).
create or replace function public.my_dates_leave_plans(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.dates_leave_planner_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat('dates_leave_views');
    perform public.bump_daily_stat('dates_leave_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'title', p.title,
          'fromDate', p.from_date,
          'toDate', p.to_date,
          'reason', p.reason,
          'status', p.status,
          'destination', p.destination,
          'notes', p.notes,
          'createdAt', p.created_at)
        order by p.from_date, p.title)
      from public.dates_leave_plans p
      where p.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_dates_leave_plans(boolean)
  from public, anon;
grant execute on function public.my_dates_leave_plans(boolean)
  to authenticated;

-- Add or edit an own leave plan.
create or replace function public.save_dates_leave_plan(
  p_id uuid, p_title text, p_from_date date,
  p_to_date date, p_reason text, p_status text,
  p_destination text, p_notes text)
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
  if not public.dates_leave_planner_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_title is null
     or char_length(btrim(p_title)) not between 1 and 80
     or p_from_date is null or p_to_date is null
     or p_to_date < p_from_date
     or p_to_date - p_from_date >= 366
     or p_from_date < v_today - interval '5 years'
     or p_from_date > v_today + interval '5 years'
     or p_to_date < v_today - interval '5 years'
     or p_to_date > v_today + interval '5 years'
     or p_reason is null
     or p_reason not in ('home', 'family', 'medical',
       'personal', 'event', 'travel', 'other')
     or p_status is null
     or p_status not in ('planned', 'applied',
       'approved', 'taken', 'cancelled')
     or char_length(coalesce(p_destination, '')) > 80
     or char_length(coalesce(p_notes, '')) > 300
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*) from public.dates_leave_plans
        where user_id = v_me) >= 50 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.dates_leave_plans (
      user_id, title, from_date, to_date, reason,
      status, destination, notes)
    values (v_me, btrim(p_title), p_from_date,
      p_to_date, p_reason, p_status,
      coalesce(p_destination, ''),
      coalesce(p_notes, ''))
    returning id into v_id;
    perform public.bump_lifetime_stat('dates_leave_added');
    perform public.bump_daily_stat('dates_leave_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.dates_leave_plans
  set title = btrim(p_title), from_date = p_from_date,
      to_date = p_to_date, reason = p_reason,
      status = p_status,
      destination = coalesce(p_destination, ''),
      notes = coalesce(p_notes, ''),
      updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own leave plans only';
  end if;
  perform public.bump_lifetime_stat('dates_leave_edited');
  perform public.bump_daily_stat('dates_leave_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_dates_leave_plan(
  uuid, text, date, date, text, text, text, text)
  from public, anon;
grant execute on function public.save_dates_leave_plan(
  uuid, text, date, date, text, text, text, text)
  to authenticated;

-- Deleting your own leave still works while off.
create or replace function public.delete_dates_leave_plan(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.dates_leave_plans
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own leave plans only';
  end if;
  perform public.bump_lifetime_stat('dates_leave_deleted');
  perform public.bump_daily_stat('dates_leave_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_dates_leave_plan(uuid)
  from public, anon;
grant execute on function public.delete_dates_leave_plan(uuid)
  to authenticated;

create or replace function
  public.admin_dates_leave_planner_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesLeavePlansNow', (select count(*)
      from public.dates_leave_plans),
    'datesLeavePeopleNow', (select count(distinct user_id)
      from public.dates_leave_plans),
    'datesLeavePlannedNow', (select count(*)
      from public.dates_leave_plans
      where status = 'planned'),
    'datesLeaveApprovedNow', (select count(*)
      from public.dates_leave_plans
      where status = 'approved'),
    'datesLeaveAdded',
      public.lifetime_stat('dates_leave_added'),
    'datesLeaveAddedToday',
      public.daily_stat('dates_leave_added'),
    'datesLeaveEdited',
      public.lifetime_stat('dates_leave_edited'),
    'datesLeaveDeleted',
      public.lifetime_stat('dates_leave_deleted'),
    'datesLeaveViews',
      public.lifetime_stat('dates_leave_views'),
    'datesLeaveViewsToday',
      public.daily_stat('dates_leave_views'));
end;
$$;
revoke all on function
  public.admin_dates_leave_planner_stats()
  from public, anon;
grant execute on function
  public.admin_dates_leave_planner_stats()
  to authenticated;

-- Laundry credit read gains the wash-filter toggle
-- state (v622 SMALL); otherwise the v621 read is
-- unchanged.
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
    'washFilterEnabled',
      public.laundry_credit_wash_filter_enabled(),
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

-- Count one wash-filter use; never any detail.
create or replace function
  public.record_laundry_credit_wash_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.laundry_credit_wash_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'laundry_credit_wash_filter_uses');
  perform public.bump_daily_stat(
    'laundry_credit_wash_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_laundry_credit_wash_filter()
  from public, anon;
grant execute on function
  public.record_laundry_credit_wash_filter()
  to authenticated;

create or replace function
  public.admin_laundry_credit_wash_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundryCreditWashFilterUses', public.lifetime_stat(
      'laundry_credit_wash_filter_uses'),
    'laundryCreditWashFilterUsesToday', public.daily_stat(
      'laundry_credit_wash_filter_uses'));
end;
$$;
revoke all on function
  public.admin_laundry_credit_wash_filter_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_credit_wash_filter_stats()
  to authenticated;
