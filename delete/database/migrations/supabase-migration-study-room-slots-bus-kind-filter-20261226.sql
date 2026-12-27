-- Study room slot booking (v606 BIG) + Bus lost
-- items kind filter (v606 SMALL).
-- Study room slots: signed-in Academics panel to book
-- a bookable study space (rooms and capacities are
-- Admin config in site_settings, seeded from the
-- central defaults, not a claim about any real room)
-- for a date and a central time slot, with a group
-- size within capacity, purpose, subject and members
-- invited by @username. Capacity is enforced here per
-- room and slot under an advisory lock; a group that
-- does not fit is waitlisted and promoted
-- automatically when a booked group cancels or
-- finishes or Admin raises capacity. The organiser
-- cancels, marks started or done, invites and removes
-- members; invited members accept or decline, joined
-- members leave. Booking details and @usernames are
-- organiser/member only by RLS and RPC; other
-- signed-in people get seats left only. Blocked
-- people cannot be invited. No public aggregate
-- counts, ratings or reminders. The bus kind filter
-- is display only in the v605 panel; only a count of
-- uses is recorded, never the kind. Lifetime counters
-- only grow. Bounds mirror ACADEMICS.studyRoomSlots
-- and BUS.lostItems.kindFilter.

insert into public.site_settings (key, value) values
  ('academics_study_room_slots_enabled', 'true'),
  ('bus_lost_items_kind_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('academics_study_room_slots_created', 0),
  ('academics_study_room_slots_waitlisted', 0),
  ('academics_study_room_slots_promoted', 0),
  ('academics_study_room_slots_cancelled', 0),
  ('academics_study_room_slots_started', 0),
  ('academics_study_room_slots_done', 0),
  ('academics_study_room_slots_invites', 0),
  ('academics_study_room_slots_members_removed', 0),
  ('academics_study_room_slots_views', 0),
  ('bus_lost_item_kind_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.academics_study_room_bookings (
  id uuid primary key default gen_random_uuid(),
  organiser_id uuid not null
    references public.user_profiles (id) on delete cascade,
  room_key text not null
    check (char_length(room_key) between 1 and 80),
  room_name text not null
    check (char_length(btrim(room_name)) between 1 and 60),
  booking_date date not null,
  slot_key text not null check (slot_key in (
    '08-10', '10-12', '12-14', '14-16', '16-18',
    '18-20', '20-22')),
  group_size integer not null
    check (group_size between 1 and 60),
  purpose text not null
    check (char_length(btrim(purpose)) between 1 and 160),
  subject text not null
    check (char_length(btrim(subject)) between 1 and 80),
  status text not null default 'booked'
    check (status in ('booked', 'waitlisted', 'started',
      'done', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  academics_study_room_bookings_slot_idx
  on public.academics_study_room_bookings
    (room_key, booking_date, slot_key, status);
create index if not exists
  academics_study_room_bookings_organiser_idx
  on public.academics_study_room_bookings
    (organiser_id, booking_date);

create table if not exists
  public.academics_study_room_members (
  booking_id uuid not null
    references public.academics_study_room_bookings (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  status text not null default 'invited'
    check (status in ('invited', 'joined')),
  created_at timestamptz not null default now(),
  primary key (booking_id, user_id)
);
create index if not exists
  academics_study_room_members_user_idx
  on public.academics_study_room_members (user_id);

alter table public.academics_study_room_bookings
  enable row level security;
alter table public.academics_study_room_bookings
  replica identity full;
alter table public.academics_study_room_members
  enable row level security;
alter table public.academics_study_room_members
  replica identity full;
revoke all on public.academics_study_room_bookings
  from public, anon, authenticated;
revoke all on public.academics_study_room_members
  from public, anon, authenticated;
grant select on public.academics_study_room_bookings
  to authenticated;
grant select on public.academics_study_room_members
  to authenticated;

create or replace function
  public.academics_study_room_slots_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'academics_study_room_slots_enabled'
      and value = 'false');
$$;
revoke all on function
  public.academics_study_room_slots_enabled()
  from public, anon, authenticated;

create or replace function
  public.bus_lost_item_kind_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_lost_items_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'bus_lost_items_kind_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.bus_lost_item_kind_filter_enabled()
  from public, anon, authenticated;

-- Bookable spaces from the central Admin setting,
-- falling back to the central defaults when the
-- setting is missing or unreadable.
create or replace function
  public.academics_study_room_rooms()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_value text;
  v_rooms jsonb;
begin
  select value into v_value from public.site_settings
    where key = 'academics_study_room_slots_rooms';
  begin
    v_rooms := v_value::jsonb;
  exception when others then
    v_rooms := null;
  end;
  if v_rooms is null
     or jsonb_typeof(v_rooms) <> 'array'
     or jsonb_array_length(v_rooms) = 0 then
    v_rooms := '[
      {"key":"study-space-a","name":"Study space A","capacity":6},
      {"key":"study-space-b","name":"Study space B","capacity":8},
      {"key":"study-space-c","name":"Study space C","capacity":4},
      {"key":"group-space-a","name":"Group space A","capacity":12}
    ]'::jsonb;
  end if;
  return v_rooms;
end;
$$;
revoke all on function public.academics_study_room_rooms()
  from public, anon, authenticated;

-- Organiser or member of one booking (RLS helper).
create or replace function
  public.academics_study_room_is_participant(
    p_booking_id uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.academics_study_room_bookings b
    where b.id = p_booking_id
      and (b.organiser_id = (select auth.uid())
        or exists (select 1
          from public.academics_study_room_members m
          where m.booking_id = b.id
            and m.user_id = (select auth.uid()))));
$$;
revoke all on function
  public.academics_study_room_is_participant(uuid)
  from public, anon;

drop policy if exists "Study room bookings participants"
  on public.academics_study_room_bookings;
create policy "Study room bookings participants"
  on public.academics_study_room_bookings
  for select to authenticated
  using (public.academics_study_room_is_participant(id));

drop policy if exists "Study room members participants"
  on public.academics_study_room_members;
create policy "Study room members participants"
  on public.academics_study_room_members
  for select to authenticated
  using (public.academics_study_room_is_participant(
    booking_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_study_room_bookings') then
    alter publication supabase_realtime
      add table public.academics_study_room_bookings;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'academics_study_room_members') then
    alter publication supabase_realtime
      add table public.academics_study_room_members;
  end if;
end $$;

-- Promote waitlisted groups for one room slot, oldest
-- first, while they fit the current capacity.
create or replace function
  public.academics_study_room_promote(
    p_room_key text, p_date date, p_slot text)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_capacity integer;
  v_used integer;
  v_row record;
begin
  select (room ->> 'capacity')::integer into v_capacity
    from jsonb_array_elements(
      public.academics_study_room_rooms()) room
    where room ->> 'key' = p_room_key;
  if v_capacity is null then return; end if;
  perform pg_advisory_xact_lock(hashtext(
    'study-room:' || p_room_key || ':' || p_date::text
    || ':' || p_slot));
  select coalesce(sum(group_size), 0) into v_used
    from public.academics_study_room_bookings
    where room_key = p_room_key and booking_date = p_date
      and slot_key = p_slot
      and status in ('booked', 'started');
  for v_row in
    select id, group_size
      from public.academics_study_room_bookings
      where room_key = p_room_key
        and booking_date = p_date and slot_key = p_slot
        and status = 'waitlisted'
      order by created_at, id
  loop
    if v_used + v_row.group_size <= v_capacity then
      update public.academics_study_room_bookings
        set status = 'booked', updated_at = now()
        where id = v_row.id and status = 'waitlisted';
      if found then
        v_used := v_used + v_row.group_size;
        perform public.bump_lifetime_stat(
          'academics_study_room_slots_promoted');
        perform public.bump_daily_stat(
          'academics_study_room_slots_promoted');
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function
  public.academics_study_room_promote(text, date, text)
  from public, anon, authenticated;

-- Panel read: rooms, seats-left availability (no
-- identities) while on, and my bookings as organiser
-- or member with group @usernames.
create or replace function
  public.my_academics_study_room_slots(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_study_room_slots_enabled();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_study_room_slots_views');
    perform public.bump_daily_stat(
      'academics_study_room_slots_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'rooms', public.academics_study_room_rooms(),
    'availability', case when not v_enabled
      then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
          'roomKey', x.room_key,
          'date', to_char(x.booking_date, 'YYYY-MM-DD'),
          'slot', x.slot_key,
          'bookedSeats', x.seats))
      from (select b.room_key, b.booking_date, b.slot_key,
              sum(b.group_size) as seats
            from public.academics_study_room_bookings b
            where b.status in ('booked', 'started')
              and b.booking_date
                between v_today and v_today + 14
            group by b.room_key, b.booking_date,
              b.slot_key) x),
      '[]'::jsonb) end,
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', b.id,
          'roomKey', b.room_key,
          'roomName', b.room_name,
          'date', to_char(b.booking_date, 'YYYY-MM-DD'),
          'slot', b.slot_key,
          'groupSize', b.group_size,
          'purpose', b.purpose,
          'subject', b.subject,
          'status', b.status,
          'mine', b.organiser_id = v_me,
          'organiserUsername',
            coalesce(op.username, ''),
          'myMemberStatus', coalesce((
            select m.status
            from public.academics_study_room_members m
            where m.booking_id = b.id
              and m.user_id = v_me), ''),
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', coalesce(mp.username, ''),
                'status', m.status)
              order by mp.username, m.user_id)
            from public.academics_study_room_members m
            join public.user_profiles mp
              on mp.id = m.user_id
            where m.booking_id = b.id), '[]'::jsonb),
          'createdAt', b.created_at)
        order by b.booking_date, b.slot_key,
          b.created_at, b.id)
      from public.academics_study_room_bookings b
      join public.user_profiles op
        on op.id = b.organiser_id
      where b.booking_date >= v_today - 30
        and (b.organiser_id = v_me
          or exists (select 1
            from public.academics_study_room_members m
            where m.booking_id = b.id
              and m.user_id = v_me))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_study_room_slots(boolean)
  from public, anon;
grant execute on function
  public.my_academics_study_room_slots(boolean)
  to authenticated;

-- Book one slot. Capacity decides booked vs
-- waitlisted under an advisory lock per room slot;
-- invites must resolve, fit the group size and not
-- be blocked either way.
create or replace function
  public.book_academics_study_room_slot(
    p_room_key text, p_date date, p_slot text,
    p_group_size integer, p_purpose text,
    p_subject text,
    p_invite_usernames text[] default '{}')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_room jsonb;
  v_capacity integer;
  v_used integer;
  v_status text;
  v_id uuid;
  v_invites text[] := coalesce(p_invite_usernames, '{}');
  v_invite_ids uuid[];
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select room into v_room
    from jsonb_array_elements(
      public.academics_study_room_rooms()) room
    where room ->> 'key' = p_room_key;
  v_capacity := (v_room ->> 'capacity')::integer;
  select array_agg(distinct lower(btrim(name)))
    into v_invites
    from unnest(v_invites) name
    where btrim(name) <> '';
  v_invites := coalesce(v_invites, '{}');
  select array_agg(p.id) into v_invite_ids
    from public.user_profiles p
    where lower(p.username) = any (v_invites);
  if not public.academics_study_room_slots_enabled()
     or v_room is null
     or p_date is null
     or p_date < v_today or p_date > v_today + 14
     or coalesce(p_slot, '') not in (
          '08-10', '10-12', '12-14', '14-16', '16-18',
          '18-20', '20-22')
     or p_group_size is null
     or p_group_size < 1 or p_group_size > v_capacity
     or char_length(btrim(coalesce(p_purpose, '')))
          not between 1 and 160
     or char_length(btrim(coalesce(p_subject, '')))
          not between 1 and 80
     or coalesce(array_length(v_invites, 1), 0)
          > p_group_size - 1
     or coalesce(array_length(v_invite_ids, 1), 0)
          <> coalesce(array_length(v_invites, 1), 0)
     or v_me = any (coalesce(v_invite_ids, '{}'))
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = any (v_invite_ids))
             or (b.blocked_id = v_me
                 and b.blocker_id = any (v_invite_ids)))
  then
    return jsonb_build_object('ok', false);
  end if;
  perform pg_advisory_xact_lock(hashtext(
    'study-room:' || p_room_key || ':' || p_date::text
    || ':' || p_slot));
  select coalesce(sum(group_size), 0) into v_used
    from public.academics_study_room_bookings
    where room_key = p_room_key and booking_date = p_date
      and slot_key = p_slot
      and status in ('booked', 'started');
  v_status := case when v_used + p_group_size <= v_capacity
    then 'booked' else 'waitlisted' end;
  insert into public.academics_study_room_bookings (
    organiser_id, room_key, room_name, booking_date,
    slot_key, group_size, purpose, subject, status)
  values (v_me, p_room_key, v_room ->> 'name', p_date,
    p_slot, p_group_size, btrim(p_purpose),
    btrim(p_subject), v_status)
  returning id into v_id;
  insert into public.academics_study_room_members (
    booking_id, user_id)
  select v_id, invite_id
    from unnest(coalesce(v_invite_ids, '{}')) invite_id;
  perform public.bump_lifetime_stat(
    'academics_study_room_slots_created');
  perform public.bump_daily_stat(
    'academics_study_room_slots_created');
  if v_status = 'waitlisted' then
    perform public.bump_lifetime_stat(
      'academics_study_room_slots_waitlisted');
    perform public.bump_daily_stat(
      'academics_study_room_slots_waitlisted');
  end if;
  for v_used in 1..coalesce(
      array_length(v_invite_ids, 1), 0) loop
    perform public.bump_lifetime_stat(
      'academics_study_room_slots_invites');
    perform public.bump_daily_stat(
      'academics_study_room_slots_invites');
  end loop;
  return jsonb_build_object(
    'ok', true, 'id', v_id, 'status', v_status);
end;
$$;
revoke all on function
  public.book_academics_study_room_slot(
    text, date, text, integer, text, text, text[])
  from public, anon;
grant execute on function
  public.book_academics_study_room_slot(
    text, date, text, integer, text, text, text[])
  to authenticated;

-- Organiser and member actions. Cancelling or
-- finishing promotes the waitlist. While off, booking,
-- inviting, accepting and starting are blocked, but
-- cancelling, finishing, declining, leaving and
-- removing members still work.
create or replace function
  public.act_academics_study_room_booking(
    p_booking_id uuid, p_action text,
    p_username text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_booking record;
  v_target uuid;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_booking
    from public.academics_study_room_bookings
    where id = p_booking_id for update;
  if not found
     or coalesce(p_action, '') not in (
          'cancel', 'start', 'done', 'invite',
          'remove_member', 'accept', 'decline', 'leave')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_action in ('invite', 'remove_member') then
    select id into v_target from public.user_profiles
      where lower(username)
        = lower(btrim(coalesce(p_username, '')));
  end if;
  if p_action = 'cancel' then
    if v_booking.organiser_id <> v_me
       or v_booking.status not in (
            'booked', 'waitlisted', 'started') then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_study_room_bookings
      set status = 'cancelled', updated_at = now()
      where id = p_booking_id;
    v_stat := 'academics_study_room_slots_cancelled';
  elsif p_action = 'start' then
    if not public.academics_study_room_slots_enabled()
       or v_booking.organiser_id <> v_me
       or v_booking.status <> 'booked'
       or v_booking.booking_date <> v_today then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_study_room_bookings
      set status = 'started', updated_at = now()
      where id = p_booking_id;
    v_stat := 'academics_study_room_slots_started';
  elsif p_action = 'done' then
    if v_booking.organiser_id <> v_me
       or v_booking.status not in ('booked', 'started')
    then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_study_room_bookings
      set status = 'done', updated_at = now()
      where id = p_booking_id;
    v_stat := 'academics_study_room_slots_done';
  elsif p_action = 'invite' then
    if not public.academics_study_room_slots_enabled()
       or v_booking.organiser_id <> v_me
       or v_booking.status not in (
            'booked', 'waitlisted', 'started')
       or v_target is null or v_target = v_me
       or exists (select 1
            from public.academics_study_room_members m
            where m.booking_id = p_booking_id
              and m.user_id = v_target)
       or (select count(*)
            from public.academics_study_room_members m
            where m.booking_id = p_booking_id)
          >= v_booking.group_size - 1
       or exists (select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = v_target)
               or (b.blocked_id = v_me
                   and b.blocker_id = v_target)) then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.academics_study_room_members (
      booking_id, user_id) values (p_booking_id, v_target);
    v_stat := 'academics_study_room_slots_invites';
  elsif p_action = 'remove_member' then
    if v_booking.organiser_id <> v_me
       or v_booking.status not in (
            'booked', 'waitlisted', 'started')
       or v_target is null
       or not exists (select 1
            from public.academics_study_room_members m
            where m.booking_id = p_booking_id
              and m.user_id = v_target) then
      return jsonb_build_object('ok', false);
    end if;
    delete from public.academics_study_room_members
      where booking_id = p_booking_id
        and user_id = v_target;
    v_stat := 'academics_study_room_slots_members_removed';
  elsif p_action = 'accept' then
    if not public.academics_study_room_slots_enabled()
       or v_booking.status not in (
            'booked', 'waitlisted', 'started')
       or not exists (select 1
            from public.academics_study_room_members m
            where m.booking_id = p_booking_id
              and m.user_id = v_me
              and m.status = 'invited') then
      return jsonb_build_object('ok', false);
    end if;
    update public.academics_study_room_members
      set status = 'joined'
      where booking_id = p_booking_id and user_id = v_me;
  elsif p_action in ('decline', 'leave') then
    if not exists (select 1
          from public.academics_study_room_members m
          where m.booking_id = p_booking_id
            and m.user_id = v_me
            and m.status = case when p_action = 'decline'
              then 'invited' else 'joined' end) then
      return jsonb_build_object('ok', false);
    end if;
    delete from public.academics_study_room_members
      where booking_id = p_booking_id and user_id = v_me;
  end if;
  if v_stat is not null then
    perform public.bump_lifetime_stat(v_stat);
    perform public.bump_daily_stat(v_stat);
  end if;
  if p_action in ('cancel', 'done') then
    perform public.academics_study_room_promote(
      v_booking.room_key, v_booking.booking_date,
      v_booking.slot_key);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.act_academics_study_room_booking(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.act_academics_study_room_booking(
    uuid, text, text)
  to authenticated;

-- Admin edits bookable spaces and capacities in the
-- central setting; saving promotes waitlisted groups
-- that now fit.
create or replace function
  public.admin_save_academics_study_room_rooms(
    p_rooms jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_rooms jsonb := '[]'::jsonb;
  v_room jsonb;
  v_name text;
  v_key text;
  v_capacity integer;
  v_slot record;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if p_rooms is null
     or jsonb_typeof(p_rooms) <> 'array'
     or jsonb_array_length(p_rooms) not between 1 and 12
  then
    return jsonb_build_object('ok', false);
  end if;
  for v_room in select value
      from jsonb_array_elements(p_rooms) loop
    v_name := btrim(coalesce(v_room ->> 'name', ''));
    v_key := trim(both '-' from regexp_replace(
      lower(v_name), '[^a-z0-9]+', '-', 'g'));
    begin
      v_capacity := (v_room ->> 'capacity')::integer;
    exception when others then
      v_capacity := null;
    end;
    if char_length(v_name) not between 1 and 60
       or v_key = '' or char_length(v_key) > 80
       or v_capacity is null
       or v_capacity not between 1 and 60
       or exists (select 1
            from jsonb_array_elements(v_rooms) existing
            where existing ->> 'key' = v_key) then
      return jsonb_build_object('ok', false);
    end if;
    v_rooms := v_rooms || jsonb_build_object(
      'key', v_key, 'name', v_name,
      'capacity', v_capacity);
  end loop;
  insert into public.site_settings (key, value)
  values ('academics_study_room_slots_rooms',
    v_rooms::text)
  on conflict (key) do update
    set value = excluded.value;
  for v_slot in
    select distinct room_key, booking_date, slot_key
      from public.academics_study_room_bookings
      where status = 'waitlisted'
        and booking_date >=
          (now() at time zone 'Asia/Kolkata')::date
  loop
    perform public.academics_study_room_promote(
      v_slot.room_key, v_slot.booking_date,
      v_slot.slot_key);
  end loop;
  return jsonb_build_object('ok', true, 'rooms', v_rooms);
end;
$$;
revoke all on function
  public.admin_save_academics_study_room_rooms(jsonb)
  from public, anon;
grant execute on function
  public.admin_save_academics_study_room_rooms(jsonb)
  to authenticated;

create or replace function
  public.admin_academics_study_room_slot_stats()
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
    'studyRoomSlotsBookedNow', (select count(*)
      from public.academics_study_room_bookings
      where status = 'booked'),
    'studyRoomSlotsWaitlistedNow', (select count(*)
      from public.academics_study_room_bookings
      where status = 'waitlisted'),
    'studyRoomSlotsStartedNow', (select count(*)
      from public.academics_study_room_bookings
      where status = 'started'),
    'studyRoomSlotsToday', (select count(*)
      from public.academics_study_room_bookings
      where booking_date = v_today
        and status in ('booked', 'waitlisted', 'started',
          'done')),
    'studyRoomSlotsCreated', public.lifetime_stat(
      'academics_study_room_slots_created'),
    'studyRoomSlotsCreatedToday', public.daily_stat(
      'academics_study_room_slots_created'),
    'studyRoomSlotsPromoted', public.lifetime_stat(
      'academics_study_room_slots_promoted'),
    'studyRoomSlotsCancelled', public.lifetime_stat(
      'academics_study_room_slots_cancelled'),
    'studyRoomSlotsDone', public.lifetime_stat(
      'academics_study_room_slots_done'),
    'studyRoomSlotsInvites', public.lifetime_stat(
      'academics_study_room_slots_invites'),
    'studyRoomSlotsViews', public.lifetime_stat(
      'academics_study_room_slots_views'),
    'studyRoomSlotsViewsToday', public.daily_stat(
      'academics_study_room_slots_views'));
end;
$$;
revoke all on function
  public.admin_academics_study_room_slot_stats()
  from public, anon;
grant execute on function
  public.admin_academics_study_room_slot_stats()
  to authenticated;

-- Count one bus kind filter use; never the kind.
create or replace function
  public.record_bus_lost_item_kind_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.bus_lost_item_kind_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_lost_item_kind_filter_uses');
  perform public.bump_daily_stat(
    'bus_lost_item_kind_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_lost_item_kind_filter()
  from public, anon;
grant execute on function
  public.record_bus_lost_item_kind_filter()
  to authenticated;

create or replace function
  public.admin_bus_lost_item_kind_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busLostItemKindFilterUses', public.lifetime_stat(
      'bus_lost_item_kind_filter_uses'),
    'busLostItemKindFilterUsesToday',
      public.daily_stat('bus_lost_item_kind_filter_uses'));
end;
$$;
revoke all on function
  public.admin_bus_lost_item_kind_filter_stats()
  from public, anon;
grant execute on function
  public.admin_bus_lost_item_kind_filter_stats()
  to authenticated;

-- Bus lost items read (v606 SMALL): same v605 payload
-- plus whether the kind filter is on, so the filter
-- row hides while its toggle (or bus lost items) is
-- off.
create or replace function public.my_bus_lost_items(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.bus_lost_items_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('bus_lost_items_views');
    perform public.bump_daily_stat('bus_lost_items_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'kindFilterEnabled',
      public.bus_lost_item_kind_filter_enabled(),
    'stops', to_jsonb(public.bus_ride_buddy_stops()),
    'myListings', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id, 'itemType', i.item_type,
          'title', i.title, 'status', i.status)
        order by i.created_at desc, i.id)
      from public.lost_found_items i
      where i.owner_id = v_me
        and i.status in ('pending', 'approved')),
      '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id,
          'userId', r.owner_id,
          'username', coalesce(p.username, ''),
          'kind', r.kind,
          'from', r.from_stop, 'to', r.to_stop,
          'date', to_char(r.report_date, 'YYYY-MM-DD'),
          'earliest', to_char(r.earliest_time, 'HH24:MI'),
          'latest', to_char(r.latest_time, 'HH24:MI'),
          'category', r.category,
          'description', r.description,
          'seatArea', r.seat_area,
          'status', r.status,
          'listingId', r.listing_id,
          'listingTitle', coalesce(li.title, ''),
          'listingStatus', coalesce(li.status, ''),
          'mine', r.owner_id = v_me,
          'createdAt', r.created_at)
        order by r.report_date desc, r.created_at desc,
          r.id)
      from public.bus_lost_item_reports r
      join public.user_profiles p on p.id = r.owner_id
      left join public.lost_found_items li
        on li.id = r.listing_id
      where r.owner_id = v_me
         or (v_enabled and r.status = 'open'
             and not exists (select 1
               from public.user_blocks b
               where (b.blocker_id = v_me
                      and b.blocked_id = r.owner_id)
                  or (b.blocker_id = r.owner_id
                      and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_lost_items(boolean)
  from public, anon;
grant execute on function public.my_bus_lost_items(boolean)
  to authenticated;
