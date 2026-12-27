-- Laundry slot booking queue (v588 BIG) + Mess order
-- pool status filter (v588 SMALL). Slot booking:
-- signed-in Laundry panel distinct from the token
-- board and staff desk; book one wash slot (date,
-- central time slot, load type), one active booking
-- per person, queue order per slot by booking time,
-- central capacity enforced server-side, waitlist
-- auto-promotes when a place frees. Own booking and
-- slots-left are functional counts only; @usernames
-- only to laundry staff/admin. No alerts, reminders,
-- ratings or public aggregate counts; token flow
-- untouched. Filter: plain All/Open/Locked/Ordered/
-- Delivered/Closed composing with pool lists + search;
-- only a count of uses is recorded. Lifetime counters
-- only grow. Slots/capacity/load types mirror
-- LAUNDRY.slotBooking; filter mirrors
-- MESS_MENU.orderPool.statusFilter.

insert into public.site_settings (key, value) values
  ('laundry_slot_booking_enabled', 'true'),
  ('mess_order_pool_status_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('laundry_slot_bookings_booked', 0),
  ('laundry_slot_bookings_waitlisted', 0),
  ('laundry_slot_bookings_promoted', 0),
  ('laundry_slot_bookings_cancelled', 0),
  ('laundry_slot_bookings_started', 0),
  ('laundry_slot_bookings_done', 0),
  ('laundry_slot_bookings_no_show', 0),
  ('laundry_slot_booking_views', 0),
  ('mess_order_pool_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.laundry_slot_bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  slot_date date not null,
  slot_id text not null check (slot_id in (
    '07:00', '09:00', '11:00', '14:00', '16:00',
    '18:00', '20:00')),
  load_type text not null check (load_type in (
    'Regular', 'Whites', 'Delicates',
    'Heavy / bedding', 'Small load')),
  status text not null default 'booked' check (status in (
    'booked', 'waitlisted', 'started', 'done',
    'cancelled', 'no_show')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists laundry_slot_bookings_slot_idx
  on public.laundry_slot_bookings
    (slot_date, slot_id, status, created_at, id);
create unique index if not exists
  laundry_slot_bookings_one_active_idx
  on public.laundry_slot_bookings (user_id)
  where status in ('booked', 'waitlisted', 'started');

alter table public.laundry_slot_bookings
  enable row level security;
revoke all on public.laundry_slot_bookings
  from public, anon, authenticated;
grant select on public.laundry_slot_bookings
  to authenticated;
drop policy if exists "Slot bookings own or staff"
  on public.laundry_slot_bookings;
create policy "Slot bookings own or staff"
  on public.laundry_slot_bookings
  for select to authenticated
  using (user_id = (select auth.uid())
    or (select auth.jwt() -> 'app_metadata' ->> 'role')
         in ('admin', 'laundry_staff'));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'laundry_slot_bookings') then
    alter publication supabase_realtime
      add table public.laundry_slot_bookings;
  end if;
end $$;

create or replace function
  public.laundry_slot_booking_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'laundry_slot_booking_enabled'
      and value = 'false');
$$;
revoke all on function public.laundry_slot_booking_enabled()
  from public, anon, authenticated;

create or replace function public.laundry_slot_staff()
returns boolean language sql stable security definer
set search_path = '' as $$
  select (select auth.jwt() -> 'app_metadata' ->> 'role')
    in ('admin', 'laundry_staff');
$$;
revoke all on function public.laundry_slot_staff()
  from public, anon, authenticated;

create or replace function public.laundry_slot_today()
returns date language sql stable security definer
set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.laundry_slot_today()
  from public, anon, authenticated;

-- Promote earliest waitlisted bookings while the slot
-- has capacity (central capacity 6). Never promotes
-- into a past date.
create or replace function
  public.laundry_slot_promote(p_date date, p_slot text)
returns integer language plpgsql security definer
set search_path = '' as $$
declare
  v_next uuid;
  v_promoted integer := 0;
begin
  if p_date < public.laundry_slot_today() then
    return 0;
  end if;
  loop
    if (select count(*) from public.laundry_slot_bookings b
        where b.slot_date = p_date and b.slot_id = p_slot
          and b.status in ('booked', 'started')) >= 6 then
      exit;
    end if;
    select b.id into v_next
    from public.laundry_slot_bookings b
    where b.slot_date = p_date and b.slot_id = p_slot
      and b.status = 'waitlisted'
    order by b.created_at, b.id
    limit 1
    for update skip locked;
    if v_next is null then exit; end if;
    update public.laundry_slot_bookings
    set status = 'booked', updated_at = now()
    where id = v_next;
    v_promoted := v_promoted + 1;
    perform public.bump_lifetime_stat(
      'laundry_slot_bookings_promoted');
    perform public.bump_daily_stat(
      'laundry_slot_bookings_promoted');
  end loop;
  return v_promoted;
end;
$$;
revoke all on function
  public.laundry_slot_promote(date, text)
  from public, anon, authenticated;

-- Panel read: own active booking with queue/waitlist
-- position, functional slot availability for the next
-- 7 days, and (staff/admin only) the queue with
-- @usernames. Others never see names.
create or replace function
  public.my_laundry_slot_bookings(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.laundry_slot_booking_enabled();
  v_staff boolean := public.laundry_slot_staff();
  v_today date := public.laundry_slot_today();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'laundry_slot_booking_views');
    perform public.bump_daily_stat(
      'laundry_slot_booking_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'isStaff', v_staff,
    'today', v_today,
    'myBooking', (
      select jsonb_build_object(
          'id', b.id, 'date', b.slot_date,
          'slotId', b.slot_id, 'loadType', b.load_type,
          'status', b.status, 'mine', true,
          'position', (
            select count(*) from public.laundry_slot_bookings q
            where q.slot_date = b.slot_date
              and q.slot_id = b.slot_id
              and q.status = case
                when b.status = 'waitlisted'
                  then 'waitlisted' else q.status end
              and (b.status = 'waitlisted'
                   or q.status in ('booked', 'started'))
              and (q.created_at, q.id) <= (b.created_at, b.id)))
      from public.laundry_slot_bookings b
      where b.user_id = v_me
        and b.status in ('booked', 'waitlisted', 'started')
      limit 1),
    'availability', coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', d.day, 'slotId', s.slot_id,
          'booked', (select count(*)
            from public.laundry_slot_bookings b
            where b.slot_date = d.day
              and b.slot_id = s.slot_id
              and b.status in ('booked', 'started')),
          'waitlisted', (select count(*)
            from public.laundry_slot_bookings b
            where b.slot_date = d.day
              and b.slot_id = s.slot_id
              and b.status = 'waitlisted'))
        order by d.day, s.slot_id)
      from generate_series(v_today, v_today + 6,
             interval '1 day') as d(day)
      cross join (values ('07:00'), ('09:00'), ('11:00'),
        ('14:00'), ('16:00'), ('18:00'), ('20:00'))
        as s(slot_id)),
      '[]'::jsonb),
    'queue', case when not v_staff then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', b.id, 'date', b.slot_date,
            'slotId', b.slot_id, 'loadType', b.load_type,
            'status', b.status,
            'username', coalesce(p.username, ''),
            'mine', b.user_id = v_me)
          order by b.slot_date, b.slot_id,
            b.created_at, b.id)
        from public.laundry_slot_bookings b
        join public.user_profiles p on p.id = b.user_id
        where b.slot_date between v_today and v_today + 6
          and b.status in ('booked', 'waitlisted', 'started')),
        '[]'::jsonb) end);
end;
$$;
revoke all on function
  public.my_laundry_slot_bookings(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_slot_bookings(boolean)
  to authenticated;

-- Book one slot. Capacity and one-active are enforced
-- here (advisory lock per slot + partial unique index
-- backstop); a full slot waitlists honestly.
create or replace function public.book_laundry_slot(
    p_date date, p_slot text, p_load text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := public.laundry_slot_today();
  v_hour integer := extract(hour from
    (now() at time zone 'Asia/Kolkata'))::integer;
  v_start integer;
  v_status text;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  v_start := case p_slot
    when '07:00' then 7 when '09:00' then 9
    when '11:00' then 11 when '14:00' then 14
    when '16:00' then 16 when '18:00' then 18
    when '20:00' then 20 else null end;
  if not public.laundry_slot_booking_enabled()
     or p_date is null or v_start is null
     or coalesce(p_load, '') not in (
       'Regular', 'Whites', 'Delicates',
       'Heavy / bedding', 'Small load')
     or p_date < v_today or p_date > v_today + 6
     or (p_date = v_today and v_start <= v_hour)
     or exists (select 1 from public.laundry_slot_bookings b
        where b.user_id = v_me
          and b.status in ('booked', 'waitlisted', 'started'))
  then
    return jsonb_build_object('ok', false);
  end if;
  perform pg_advisory_xact_lock(hashtext(
    'laundry_slot:' || p_date::text || ':' || p_slot));
  if exists (select 1 from public.laundry_slot_bookings b
      where b.user_id = v_me
        and b.status in ('booked', 'waitlisted', 'started'))
  then
    return jsonb_build_object('ok', false);
  end if;
  v_status := case when (select count(*)
      from public.laundry_slot_bookings b
      where b.slot_date = p_date and b.slot_id = p_slot
        and b.status in ('booked', 'started')) >= 6
    then 'waitlisted' else 'booked' end;
  begin
    insert into public.laundry_slot_bookings (
      user_id, slot_date, slot_id, load_type, status)
    values (v_me, p_date, p_slot, p_load, v_status)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false);
  end;
  perform public.bump_lifetime_stat(
    'laundry_slot_bookings_' || v_status);
  perform public.bump_daily_stat(
    'laundry_slot_bookings_' || v_status);
  return jsonb_build_object('ok', true, 'id', v_id,
    'status', v_status);
end;
$$;
revoke all on function
  public.book_laundry_slot(date, text, text)
  from public, anon;
grant execute on function
  public.book_laundry_slot(date, text, text)
  to authenticated;

-- Own cancel/start/done; staff/admin no-show/complete.
-- Freeing a booked/started place promotes the
-- waitlist server-side. Off blocks everything except
-- cancelling your own (which still promotes).
create or replace function
  public.manage_laundry_slot_booking(
    p_booking_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.laundry_slot_booking_enabled();
  v_staff boolean := public.laundry_slot_staff();
  v_row public.laundry_slot_bookings%rowtype;
  v_next text;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_row from public.laundry_slot_bookings
  where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'cancel' and v_row.user_id = v_me
     and v_row.status in ('booked', 'waitlisted') then
    v_next := 'cancelled'; v_stat := 'cancelled';
  elsif not v_enabled then
    return jsonb_build_object('ok', false);
  elsif p_action = 'start' and v_row.user_id = v_me
     and v_row.status = 'booked'
     and v_row.slot_date = public.laundry_slot_today() then
    v_next := 'started'; v_stat := 'started';
  elsif p_action = 'done' and v_row.user_id = v_me
     and v_row.status = 'started' then
    v_next := 'done'; v_stat := 'done';
  elsif p_action = 'no_show' and v_staff
     and v_row.status in ('booked', 'started') then
    v_next := 'no_show'; v_stat := 'no_show';
  elsif p_action = 'complete' and v_staff
     and v_row.status in ('booked', 'started') then
    v_next := 'done'; v_stat := 'done';
  else
    return jsonb_build_object('ok', false);
  end if;
  update public.laundry_slot_bookings
  set status = v_next, updated_at = now()
  where id = v_row.id;
  perform public.bump_lifetime_stat(
    'laundry_slot_bookings_' || v_stat);
  perform public.bump_daily_stat(
    'laundry_slot_bookings_' || v_stat);
  if v_row.status in ('booked', 'started')
     and v_next in ('cancelled', 'done', 'no_show') then
    perform pg_advisory_xact_lock(hashtext(
      'laundry_slot:' || v_row.slot_date::text
      || ':' || v_row.slot_id));
    perform public.laundry_slot_promote(
      v_row.slot_date, v_row.slot_id);
  end if;
  return jsonb_build_object('ok', true, 'status', v_next);
end;
$$;
revoke all on function
  public.manage_laundry_slot_booking(uuid, text)
  from public, anon;
grant execute on function
  public.manage_laundry_slot_booking(uuid, text)
  to authenticated;

create or replace function
  public.admin_laundry_slot_booking_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'slotBookingsBookedNow', (select count(*)
      from public.laundry_slot_bookings
      where status = 'booked'),
    'slotBookingsWaitlistedNow', (select count(*)
      from public.laundry_slot_bookings
      where status = 'waitlisted'),
    'slotBookingsStartedNow', (select count(*)
      from public.laundry_slot_bookings
      where status = 'started'),
    'slotBookingsTodayNow', (select count(*)
      from public.laundry_slot_bookings
      where slot_date = public.laundry_slot_today()
        and status in ('booked', 'waitlisted', 'started')),
    'slotBookingsBooked', public.lifetime_stat(
      'laundry_slot_bookings_booked'),
    'slotBookingsBookedToday', public.daily_stat(
      'laundry_slot_bookings_booked'),
    'slotBookingsWaitlisted', public.lifetime_stat(
      'laundry_slot_bookings_waitlisted'),
    'slotBookingsPromoted', public.lifetime_stat(
      'laundry_slot_bookings_promoted'),
    'slotBookingsCancelled', public.lifetime_stat(
      'laundry_slot_bookings_cancelled'),
    'slotBookingsStarted', public.lifetime_stat(
      'laundry_slot_bookings_started'),
    'slotBookingsDone', public.lifetime_stat(
      'laundry_slot_bookings_done'),
    'slotBookingsNoShow', public.lifetime_stat(
      'laundry_slot_bookings_no_show'),
    'slotBookingViews', public.lifetime_stat(
      'laundry_slot_booking_views'),
    'slotBookingViewsToday', public.daily_stat(
      'laundry_slot_booking_views'));
end;
$$;
revoke all on function
  public.admin_laundry_slot_booking_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_slot_booking_stats()
  to authenticated;

create or replace function
  public.mess_order_pool_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_order_pool_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'mess_order_pool_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.mess_order_pool_status_filter_enabled()
  from public, anon, authenticated;

-- Count one status filter use; never the status.
create or replace function
  public.record_mess_order_pool_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.mess_order_pool_status_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_order_pool_status_filter_uses');
  perform public.bump_daily_stat(
    'mess_order_pool_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_mess_order_pool_status_filter()
  from public, anon;
grant execute on function
  public.record_mess_order_pool_status_filter()
  to authenticated;

create or replace function
  public.admin_mess_order_pool_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'orderPoolStatusFilterUses', public.lifetime_stat(
      'mess_order_pool_status_filter_uses'),
    'orderPoolStatusFilterUsesToday', public.daily_stat(
      'mess_order_pool_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_mess_order_pool_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_mess_order_pool_status_filter_stats()
  to authenticated;

-- Order pool panel read gains statusFilterEnabled
-- (v588 SMALL); otherwise identical to v587.
create or replace function
  public.my_mess_order_pools(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.mess_order_pool_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'mess_order_pool_views');
    perform public.bump_daily_stat(
      'mess_order_pool_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'statusFilterEnabled',
      public.mess_order_pool_status_filter_enabled(),
    'pools', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id,
          'code', case when mine.status = 'joined'
            then p.code else '' end,
          'place', p.place, 'title', p.title,
          'note', p.note, 'orderBy', p.order_by,
          'status', p.status,
          'organiserUsername', coalesce(op.username, ''),
          'mine', p.organiser_id = v_me,
          'myStatus', mine.status,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', coalesce(mp.username, ''),
                'status', m.status,
                'isOrganiser', m.user_id = p.organiser_id,
                'totalPaise', case
                  when mine.status <> 'joined' then 0
                  else coalesce((
                    select sum(i.qty * i.price_paise)
                    from public.mess_order_pool_items i
                    where i.pool_id = p.id
                      and i.user_id = m.user_id), 0) end)
              order by (m.user_id = p.organiser_id) desc,
                m.created_at, m.user_id)
            from public.mess_order_pool_members m
            join public.user_profiles mp on mp.id = m.user_id
            where m.pool_id = p.id
              and m.status in ('invited', 'joined')),
            '[]'::jsonb),
          'items', case when mine.status <> 'joined'
            then '[]'::jsonb
            else coalesce((
              select jsonb_agg(jsonb_build_object(
                  'id', i.id,
                  'username', coalesce(ip.username, ''),
                  'mine', i.user_id = v_me,
                  'name', i.name, 'qty', i.qty,
                  'pricePaise', i.price_paise)
                order by i.created_at, i.id)
              from public.mess_order_pool_items i
              join public.user_profiles ip
                on ip.id = i.user_id
              where i.pool_id = p.id), '[]'::jsonb) end,
          'totalPaise', case when mine.status <> 'joined'
            then 0
            else coalesce((
              select sum(i.qty * i.price_paise)
              from public.mess_order_pool_items i
              where i.pool_id = p.id), 0) end,
          'myTotalPaise', coalesce((
            select sum(i.qty * i.price_paise)
            from public.mess_order_pool_items i
            where i.pool_id = p.id and i.user_id = v_me), 0),
          'converted', p.converted_expense_id is not null,
          'createdAt', p.created_at)
        order by p.order_by, p.created_at desc, p.id)
      from public.mess_order_pools p
      join public.mess_order_pool_members mine
        on mine.pool_id = p.id and mine.user_id = v_me
        and mine.status in ('invited', 'joined')
      join public.user_profiles op on op.id = p.organiser_id
      where not (mine.status = 'invited' and exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_me
               and b.blocked_id = p.organiser_id)
           or (b.blocker_id = p.organiser_id
               and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_mess_order_pools(boolean)
  from public, anon;
grant execute on function public.my_mess_order_pools(boolean)
  to authenticated;

