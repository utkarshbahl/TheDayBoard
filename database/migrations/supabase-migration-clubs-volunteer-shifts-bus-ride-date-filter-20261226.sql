-- Clubs volunteer shifts (v583 BIG) + Bus ride buddy date
-- filter (v583 SMALL). An organiser opens a volunteer
-- call for a central club with roles/shifts (role,
-- start/end, slots needed); signed-in people sign up or
-- withdraw, the organiser approves/declines, marks
-- checked-in/no-show after the shift and closes the
-- call. Capacity is enforced server-side (approved plus
-- checked-in never exceeds slots). Approved names show
-- only to the organiser and the person themselves; no
-- public aggregate counts (slots left is functional).
-- Blocked pairs never see each other's calls. The date
-- filter is plain All/Today/Tomorrow/This week on the
-- device in campus time; only a count of uses is
-- recorded, never the choice. Admin counts only.
-- Lifetime counters only grow. Limits mirror
-- CLUBS.volunteerShifts and BUS.rideBuddy.dateFilter.

insert into public.site_settings (key, value) values
  ('clubs_volunteer_shifts_enabled', 'true'),
  ('bus_ride_buddy_date_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('club_volunteer_views', 0),
  ('club_volunteer_calls_created', 0),
  ('club_volunteer_signups', 0),
  ('club_volunteer_approvals', 0),
  ('club_volunteer_declines', 0),
  ('club_volunteer_withdrawals', 0),
  ('club_volunteer_check_ins', 0),
  ('club_volunteer_no_shows', 0),
  ('club_volunteer_calls_closed', 0),
  ('bus_ride_buddy_date_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_volunteer_calls (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null
    references auth.users (id) on delete cascade,
  club_slug text not null
    check (char_length(btrim(club_slug)) between 1 and 80),
  title text not null
    check (char_length(btrim(title)) between 1 and 80),
  event_date date not null,
  place text not null default ''
    check (char_length(place) <= 80),
  note text not null default ''
    check (char_length(note) <= 300),
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.club_volunteer_shifts (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null
    references public.club_volunteer_calls (id)
    on delete cascade,
  role text not null
    check (char_length(btrim(role)) between 1 and 60),
  start_time time not null,
  end_time time not null,
  slots integer not null check (slots between 1 and 50),
  created_at timestamptz not null default now(),
  check (start_time < end_time)
);
create table if not exists public.club_volunteer_signups (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null
    references public.club_volunteer_shifts (id)
    on delete cascade,
  user_id uuid not null
    references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined',
      'withdrawn', 'checked_in', 'no_show')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shift_id, user_id)
);
create index if not exists club_volunteer_calls_browse_idx
  on public.club_volunteer_calls (status, event_date);
create index if not exists club_volunteer_calls_org_idx
  on public.club_volunteer_calls (organizer_id, event_date);
create index if not exists club_volunteer_shifts_call_idx
  on public.club_volunteer_shifts (call_id, start_time);
create index if not exists club_volunteer_signups_user_idx
  on public.club_volunteer_signups (user_id, status);
create index if not exists club_volunteer_signups_shift_idx
  on public.club_volunteer_signups (shift_id, status);

create or replace function public.club_volunteer_blocked(
  p_user_id uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = (select auth.uid())
           and b.blocked_id = p_user_id)
       or (b.blocker_id = p_user_id
           and b.blocked_id = (select auth.uid())));
$$;
revoke all on function public.club_volunteer_blocked(uuid)
  from public, anon;
grant execute on function public.club_volunteer_blocked(uuid)
  to authenticated;

alter table public.club_volunteer_calls
  enable row level security;
alter table public.club_volunteer_calls replica identity full;
revoke all on public.club_volunteer_calls
  from public, anon, authenticated;
grant select on public.club_volunteer_calls to authenticated;
drop policy if exists "Signed-in read volunteer calls"
  on public.club_volunteer_calls;
create policy "Signed-in read volunteer calls"
  on public.club_volunteer_calls
  for select to authenticated
  using (organizer_id = (select auth.uid())
    or not public.club_volunteer_blocked(organizer_id));

alter table public.club_volunteer_shifts
  enable row level security;
alter table public.club_volunteer_shifts replica identity full;
revoke all on public.club_volunteer_shifts
  from public, anon, authenticated;
grant select on public.club_volunteer_shifts to authenticated;
drop policy if exists "Signed-in read volunteer shifts"
  on public.club_volunteer_shifts;
create policy "Signed-in read volunteer shifts"
  on public.club_volunteer_shifts
  for select to authenticated
  using (exists (select 1 from public.club_volunteer_calls c
    where c.id = call_id
      and (c.organizer_id = (select auth.uid())
        or not public.club_volunteer_blocked(c.organizer_id))));

alter table public.club_volunteer_signups
  enable row level security;
alter table public.club_volunteer_signups replica identity full;
revoke all on public.club_volunteer_signups
  from public, anon, authenticated;
grant select on public.club_volunteer_signups to authenticated;
drop policy if exists "Own or organiser read volunteer signups"
  on public.club_volunteer_signups;
create policy "Own or organiser read volunteer signups"
  on public.club_volunteer_signups
  for select to authenticated
  using (user_id = (select auth.uid())
    or exists (select 1
      from public.club_volunteer_shifts sh
      join public.club_volunteer_calls c on c.id = sh.call_id
      where sh.id = shift_id
        and c.organizer_id = (select auth.uid())));

do $$
declare t text;
begin
  foreach t in array array['club_volunteer_calls',
      'club_volunteer_shifts', 'club_volunteer_signups'] loop
    if not exists (select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public' and tablename = t) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        t);
    end if;
  end loop;
end $$;

create or replace function public.clubs_volunteer_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_volunteer_shifts_enabled'
      and value = 'false');
$$;
revoke all on function public.clubs_volunteer_enabled()
  from public, anon, authenticated;

-- Central club slugs, mirroring CLUBS.items in config.js.
create or replace function public.club_volunteer_club_slugs()
returns text[] language sql immutable security definer
set search_path = '' as $$
  select array['astronomy','cipher','cybros','e-cell',
    'finlogue','phoenix','qbit','tedx','aaveg','capriccio',
    'eminence','fundoo','imagination','insignia',
    'rendition','sankalp','vignette','badminton',
    'basketball','carrom','chess','cricket','football',
    'kabaddi','lawn-tennis','squash','table-tennis',
    'volleyball','zenith'];
$$;
revoke all on function public.club_volunteer_club_slugs()
  from public, anon, authenticated;

create or replace function public.my_club_volunteer_shifts(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_volunteer_enabled() then
    return jsonb_build_object('enabled', false,
      'calls', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('club_volunteer_views');
    perform public.bump_daily_stat('club_volunteer_views');
  end if;
  return jsonb_build_object('enabled', true, 'calls',
    coalesce((select jsonb_agg(call order by
        call ->> 'date', call ->> 'title')
      from (select jsonb_build_object(
        'id', c.id, 'clubSlug', c.club_slug,
        'title', c.title, 'date', c.event_date,
        'place', c.place, 'note', c.note,
        'status', c.status,
        'isOrganizer', c.organizer_id = v_me,
        'organizerUsername', coalesce((select pr.username
          from public.user_profiles pr
          where pr.id = c.organizer_id), ''),
        'shifts', coalesce((select jsonb_agg(
            jsonb_build_object(
              'id', sh.id, 'role', sh.role,
              'start', sh.start_time, 'end', sh.end_time,
              'slots', sh.slots,
              'approvedCount', (select count(*)
                from public.club_volunteer_signups sg
                where sg.shift_id = sh.id
                  and sg.status in ('approved',
                    'checked_in')),
              'mySignup', (select jsonb_build_object(
                  'id', sg.id, 'status', sg.status)
                from public.club_volunteer_signups sg
                where sg.shift_id = sh.id
                  and sg.user_id = v_me))
            order by sh.start_time, sh.role)
          from public.club_volunteer_shifts sh
          where sh.call_id = c.id), '[]'::jsonb),
        'signups', coalesce((select jsonb_agg(
            jsonb_build_object(
              'id', sg.id, 'shiftId', sg.shift_id,
              'role', sh.role, 'status', sg.status,
              'username', coalesce((select pr.username
                from public.user_profiles pr
                where pr.id = sg.user_id), ''))
            order by sh.start_time, sg.created_at)
          from public.club_volunteer_signups sg
          join public.club_volunteer_shifts sh
            on sh.id = sg.shift_id
          where sh.call_id = c.id
            and (c.organizer_id = v_me
              or sg.user_id = v_me)), '[]'::jsonb)
      ) as call
      from public.club_volunteer_calls c
      where (c.organizer_id = v_me
          or not public.club_volunteer_blocked(
            c.organizer_id))
        and ((c.status = 'open' and c.event_date >= v_today)
          or c.organizer_id = v_me
          or exists (select 1
            from public.club_volunteer_signups sg
            join public.club_volunteer_shifts sh
              on sh.id = sg.shift_id
            where sh.call_id = c.id and sg.user_id = v_me))
      ) calls), '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_club_volunteer_shifts(boolean) from public, anon;
grant execute on function
  public.my_club_volunteer_shifts(boolean) to authenticated;

create or replace function public.create_club_volunteer_call(
  p_club_slug text, p_title text, p_event_date date,
  p_place text, p_note text, p_shifts jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_call uuid;
  v_shift jsonb;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_volunteer_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  if p_club_slug is null
      or not (p_club_slug
        = any (public.club_volunteer_club_slugs()))
      or char_length(btrim(coalesce(p_title, '')))
        not between 1 and 80
      or p_event_date is null
      or p_event_date < v_today
      or p_event_date > v_today + 90
      or char_length(coalesce(p_place, '')) > 80
      or char_length(coalesce(p_note, '')) > 300
      or p_shifts is null
      or jsonb_typeof(p_shifts) <> 'array'
      or jsonb_array_length(p_shifts) not between 1 and 12
  then return jsonb_build_object('ok', false); end if;
  for v_shift in select * from jsonb_array_elements(p_shifts)
  loop
    if char_length(btrim(coalesce(v_shift ->> 'role', '')))
          not between 1 and 60
        or (v_shift ->> 'start') is null
        or (v_shift ->> 'end') is null
        or (v_shift ->> 'start')::time
          >= (v_shift ->> 'end')::time
        or coalesce((v_shift ->> 'slots')::integer, 0)
          not between 1 and 50
    then return jsonb_build_object('ok', false); end if;
  end loop;
  insert into public.club_volunteer_calls
    (organizer_id, club_slug, title, event_date, place, note)
  values (v_me, p_club_slug, btrim(p_title), p_event_date,
    btrim(coalesce(p_place, '')), btrim(coalesce(p_note, '')))
  returning id into v_call;
  insert into public.club_volunteer_shifts
    (call_id, role, start_time, end_time, slots)
  select v_call, btrim(e ->> 'role'), (e ->> 'start')::time,
    (e ->> 'end')::time, (e ->> 'slots')::integer
  from jsonb_array_elements(p_shifts) e;
  perform public.bump_lifetime_stat(
    'club_volunteer_calls_created');
  perform public.bump_daily_stat(
    'club_volunteer_calls_created');
  return jsonb_build_object('ok', true, 'id', v_call);
exception when others then
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function public.create_club_volunteer_call(
  text, text, date, text, text, jsonb) from public, anon;
grant execute on function public.create_club_volunteer_call(
  text, text, date, text, text, jsonb) to authenticated;

create or replace function public.act_club_volunteer_signup(
  p_action text, p_shift uuid default null,
  p_signup uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_now timestamp := now() at time zone 'Asia/Kolkata';
  v_call public.club_volunteer_calls%rowtype;
  v_shift public.club_volunteer_shifts%rowtype;
  v_signup public.club_volunteer_signups%rowtype;
  v_approved integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_action = 'signup' then
    if not public.clubs_volunteer_enabled() then
      return jsonb_build_object('ok', false);
    end if;
    select sh.* into v_shift
      from public.club_volunteer_shifts sh where sh.id = p_shift;
    if not found then return jsonb_build_object('ok', false);
    end if;
    select c.* into v_call from public.club_volunteer_calls c
      where c.id = v_shift.call_id;
    if v_call.status <> 'open'
        or v_call.organizer_id = v_me
        or public.club_volunteer_blocked(v_call.organizer_id)
        or (v_call.event_date::timestamp + v_shift.end_time)
          <= v_now
    then return jsonb_build_object('ok', false); end if;
    select sg.* into v_signup
      from public.club_volunteer_signups sg
      where sg.shift_id = p_shift and sg.user_id = v_me;
    if found and v_signup.status in ('pending', 'approved',
        'checked_in', 'no_show') then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.club_volunteer_signups
      (shift_id, user_id, status)
    values (p_shift, v_me, 'pending')
    on conflict (shift_id, user_id) do update
      set status = 'pending', updated_at = now();
    perform public.bump_lifetime_stat('club_volunteer_signups');
    perform public.bump_daily_stat('club_volunteer_signups');
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'withdraw' then
    update public.club_volunteer_signups sg
      set status = 'withdrawn', updated_at = now()
      where sg.shift_id = p_shift and sg.user_id = v_me
        and sg.status in ('pending', 'approved');
    if not found then return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat(
      'club_volunteer_withdrawals');
    perform public.bump_daily_stat(
      'club_volunteer_withdrawals');
    return jsonb_build_object('ok', true);
  end if;
  if p_action in ('approve', 'decline', 'checked_in',
      'no_show') then
    if not public.clubs_volunteer_enabled() then
      return jsonb_build_object('ok', false);
    end if;
    select sg.* into v_signup
      from public.club_volunteer_signups sg
      where sg.id = p_signup;
    if not found then return jsonb_build_object('ok', false);
    end if;
    select sh.* into v_shift
      from public.club_volunteer_shifts sh
      where sh.id = v_signup.shift_id for update;
    select c.* into v_call from public.club_volunteer_calls c
      where c.id = v_shift.call_id;
    if v_call.organizer_id <> v_me then
      return jsonb_build_object('ok', false);
    end if;
    if p_action = 'approve' then
      if v_signup.status <> 'pending' then
        return jsonb_build_object('ok', false);
      end if;
      select count(*) into v_approved
        from public.club_volunteer_signups sg
        where sg.shift_id = v_shift.id
          and sg.status in ('approved', 'checked_in');
      if v_approved >= v_shift.slots then
        return jsonb_build_object('ok', false);
      end if;
    elsif p_action = 'decline' then
      if v_signup.status <> 'pending' then
        return jsonb_build_object('ok', false);
      end if;
    else
      if v_signup.status <> 'approved'
          or (v_call.event_date::timestamp
            + v_shift.end_time) > v_now then
        return jsonb_build_object('ok', false);
      end if;
    end if;
    update public.club_volunteer_signups
      set status = case p_action
            when 'approve' then 'approved'
            when 'decline' then 'declined'
            else p_action end,
          updated_at = now()
      where id = p_signup;
    perform public.bump_lifetime_stat(case p_action
      when 'approve' then 'club_volunteer_approvals'
      when 'decline' then 'club_volunteer_declines'
      when 'checked_in' then 'club_volunteer_check_ins'
      else 'club_volunteer_no_shows' end);
    perform public.bump_daily_stat(case p_action
      when 'approve' then 'club_volunteer_approvals'
      when 'decline' then 'club_volunteer_declines'
      when 'checked_in' then 'club_volunteer_check_ins'
      else 'club_volunteer_no_shows' end);
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function public.act_club_volunteer_signup(
  text, uuid, uuid) from public, anon;
grant execute on function public.act_club_volunteer_signup(
  text, uuid, uuid) to authenticated;

create or replace function public.act_club_volunteer_call(
  p_call uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_action <> 'close' then
    return jsonb_build_object('ok', false);
  end if;
  update public.club_volunteer_calls
    set status = 'closed', updated_at = now()
    where id = p_call and organizer_id = v_me
      and status = 'open';
  if not found then return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'club_volunteer_calls_closed');
  perform public.bump_daily_stat('club_volunteer_calls_closed');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.act_club_volunteer_call(
  uuid, text) from public, anon;
grant execute on function public.act_club_volunteer_call(
  uuid, text) to authenticated;

create or replace function
  public.admin_clubs_volunteer_shifts_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'volunteerViews',
      public.lifetime_stat('club_volunteer_views'),
    'volunteerViewsToday',
      public.daily_stat('club_volunteer_views'),
    'volunteerCallsCreated',
      public.lifetime_stat('club_volunteer_calls_created'),
    'volunteerCallsCreatedToday',
      public.daily_stat('club_volunteer_calls_created'),
    'volunteerCallsOpenNow', (select count(*)
      from public.club_volunteer_calls where status = 'open'
        and event_date
          >= (now() at time zone 'Asia/Kolkata')::date),
    'volunteerShiftsNow', (select count(*)
      from public.club_volunteer_shifts),
    'volunteerSignups',
      public.lifetime_stat('club_volunteer_signups'),
    'volunteerSignupsToday',
      public.daily_stat('club_volunteer_signups'),
    'volunteerApprovals',
      public.lifetime_stat('club_volunteer_approvals'),
    'volunteerDeclines',
      public.lifetime_stat('club_volunteer_declines'),
    'volunteerWithdrawals',
      public.lifetime_stat('club_volunteer_withdrawals'),
    'volunteerCheckIns',
      public.lifetime_stat('club_volunteer_check_ins'),
    'volunteerNoShows',
      public.lifetime_stat('club_volunteer_no_shows'),
    'volunteerCallsClosed',
      public.lifetime_stat('club_volunteer_calls_closed'));
end;
$$;
revoke all on function
  public.admin_clubs_volunteer_shifts_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_volunteer_shifts_stats()
  to authenticated;

-- Ride buddy date filter (SMALL): needs ride buddies on.
create or replace function
  public.bus_ride_buddy_date_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.bus_ride_buddy_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'bus_ride_buddy_date_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.bus_ride_buddy_date_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_bus_ride_buddy_date_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if not public.bus_ride_buddy_date_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'bus_ride_buddy_date_filter_uses');
  perform public.bump_daily_stat(
    'bus_ride_buddy_date_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_bus_ride_buddy_date_filter()
  from public, anon;
grant execute on function
  public.record_bus_ride_buddy_date_filter()
  to authenticated;

create or replace function
  public.admin_bus_ride_buddy_date_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'busRideBuddyDateFilterUses', public.lifetime_stat(
      'bus_ride_buddy_date_filter_uses'),
    'busRideBuddyDateFilterUsesToday', public.daily_stat(
      'bus_ride_buddy_date_filter_uses'));
end;
$$;
revoke all on function
  public.admin_bus_ride_buddy_date_filter_stats()
  from public, anon;
grant execute on function
  public.admin_bus_ride_buddy_date_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
