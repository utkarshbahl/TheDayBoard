-- Bus group trip board (v547 BIG) + Coding copy contest
-- diary (v547 SMALL). Trip board deepens Bus Live group:
-- members plan a group trip together (route, date, time,
-- meeting stop), join by code, leave, add trip notes, see
-- which members are sharing Bus Live right now, and keep
-- past trips. Member-only reads (RLS), RPC-only writes;
-- Admin sees counts only. Copying a contest diary is
-- clipboard-only on the device; the server records counts
-- clamped to the person's real diary entries, never the
-- entries. Lifetime counters only ever grow. Labels/limits
-- mirror BUS_LIVE.group.tripBoard and
-- CODING.contests.diary.copy in config.js.

insert into public.site_settings (key, value) values
  ('bus_group_trip_board_enabled', 'true'),
  ('coding_contest_diary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('bus_group_trip_board_views', 0),
  ('bus_group_trips_created', 0),
  ('bus_group_trip_joins', 0),
  ('bus_group_trip_notes', 0),
  ('coding_contest_diary_copies', 0),
  ('coding_contest_diary_copy_entries', 0)
on conflict (stat_key) do nothing;

create table if not exists public.bus_group_trips (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  route text not null check (route in (
    'LNMIIT → Raja Park', 'LNMIIT → Ajmeri Gate',
    'Raja Park → LNMIIT', 'Ajmeri Gate → LNMIIT')),
  trip_date date not null,
  trip_time time not null,
  meeting_stop text not null check (meeting_stop in
    ('LNMIIT', 'Raja Park', 'Ajmeri Gate')),
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.bus_group_trip_members (
  trip_id uuid not null references public.bus_group_trips (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index if not exists bus_group_trip_members_user_idx
  on public.bus_group_trip_members (user_id, trip_id);
create table if not exists public.bus_group_trip_notes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.bus_group_trips (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists bus_group_trip_notes_trip_idx
  on public.bus_group_trip_notes (trip_id, created_at);

create or replace function public.bus_group_trip_board_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('bus_live_group_enabled',
                  'bus_group_trip_board_enabled')
      and value = 'false');
$$;
revoke all on function public.bus_group_trip_board_enabled()
  from public, anon, authenticated;

create or replace function public.is_bus_group_trip_member(
  p_trip uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.bus_group_trip_members
    where trip_id = p_trip and user_id = p_user);
$$;
revoke all on function
  public.is_bus_group_trip_member(uuid, uuid)
  from public, anon, authenticated;

alter table public.bus_group_trips enable row level security;
alter table public.bus_group_trip_members
  enable row level security;
alter table public.bus_group_trip_notes
  enable row level security;
revoke all on public.bus_group_trips
  from public, anon, authenticated;
revoke all on public.bus_group_trip_members
  from public, anon, authenticated;
revoke all on public.bus_group_trip_notes
  from public, anon, authenticated;
grant select on public.bus_group_trips to authenticated;
grant select on public.bus_group_trip_members to authenticated;
grant select on public.bus_group_trip_notes to authenticated;
drop policy if exists "Trip members only"
  on public.bus_group_trips;
create policy "Trip members only" on public.bus_group_trips
  for select to authenticated
  using (public.is_bus_group_trip_member(
    id, (select auth.uid())));
drop policy if exists "Trip members only"
  on public.bus_group_trip_members;
create policy "Trip members only"
  on public.bus_group_trip_members
  for select to authenticated
  using (public.is_bus_group_trip_member(
    trip_id, (select auth.uid())));
drop policy if exists "Trip members only"
  on public.bus_group_trip_notes;
create policy "Trip members only" on public.bus_group_trip_notes
  for select to authenticated
  using (public.is_bus_group_trip_member(
    trip_id, (select auth.uid())));

-- Every trip the caller is a member of (upcoming and past),
-- with members, notes and members sharing Bus Live now.
create or replace function public.my_bus_group_trips(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_group_trip_board_enabled() then
    return jsonb_build_object('enabled', false,
      'trips', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'bus_group_trip_board_views');
    perform public.bump_daily_stat('bus_group_trip_board_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'trips', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'route', t.route,
        'date', t.trip_date,
        'time', to_char(t.trip_time, 'HH24:MI'),
        'meetingStop', t.meeting_stop,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.cancelled_at is not null then 'cancelled'
          when ((t.trip_date + t.trip_time)
                at time zone 'Asia/Kolkata') < now()
            then 'past'
          else 'upcoming' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.bus_group_trip_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.trip_id = t.id), '[]'::jsonb),
        'liveRiders', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username, 'route', s.route,
            'updatedAt', s.updated_at)
            order by s.updated_at desc)
          from public.bus_group_trip_members m
          join public.bus_live_shares s
            on s.user_id = m.user_id
           and s.expires_at > now()
          left join public.user_profiles p on p.id = m.user_id
          where m.trip_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at)
            order by n.created_at)
          from public.bus_group_trip_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.trip_id = t.id), '[]'::jsonb))
        order by t.trip_date, t.trip_time)
      from public.bus_group_trips t
      where public.is_bus_group_trip_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_bus_group_trips(boolean)
  from public, anon;
grant execute on function public.my_bus_group_trips(boolean)
  to authenticated;

create or replace function public.create_bus_group_trip(
  p_route text, p_date date, p_time time, p_meeting_stop text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_group_trip_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_route not in ('LNMIIT → Raja Park',
       'LNMIIT → Ajmeri Gate', 'Raja Park → LNMIIT',
       'Ajmeri Gate → LNMIIT')
     or p_meeting_stop not in
       ('LNMIIT', 'Raja Park', 'Ajmeri Gate')
     or p_date is null or p_time is null
     or p_date < v_today or p_date > v_today + 366 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.bus_group_trips
        (code, created_by, route, trip_date, trip_time,
         meeting_stop)
      values (v_code, v_me, p_route, p_date, p_time,
              p_meeting_stop)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.bus_group_trip_members (trip_id, user_id)
  values (v_id, v_me);
  perform public.bump_lifetime_stat('bus_group_trips_created');
  perform public.bump_daily_stat('bus_group_trips_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_bus_group_trip(
  text, date, time, text) from public, anon;
grant execute on function public.create_bus_group_trip(
  text, date, time, text) to authenticated;

create or replace function public.join_bus_group_trip(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_trip public.bus_group_trips%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_group_trip_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_trip from public.bus_group_trips t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.cancelled_at is null
     and ((t.trip_date + t.trip_time)
          at time zone 'Asia/Kolkata') >= now();
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_bus_group_trip_member(v_trip.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.bus_group_trip_members m
   where m.trip_id = v_trip.id;
  if v_members >= 20 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.bus_group_trip_members (trip_id, user_id)
  values (v_trip.id, v_me)
  on conflict (trip_id, user_id) do nothing;
  perform public.bump_lifetime_stat('bus_group_trip_joins');
  perform public.bump_daily_stat('bus_group_trip_joins');
  return jsonb_build_object('ok', true, 'id', v_trip.id);
end;
$$;
revoke all on function public.join_bus_group_trip(text)
  from public, anon;
grant execute on function public.join_bus_group_trip(text)
  to authenticated;

-- Leaving always works; the creator cancels instead so the
-- trip stays on everyone's board as cancelled/past.
create or replace function public.leave_bus_group_trip(
  p_trip uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.bus_group_trips t where t.id = p_trip;
  if v_creator is null
     or not public.is_bus_group_trip_member(p_trip, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.bus_group_trips t
       set cancelled_at = coalesce(t.cancelled_at, now())
     where t.id = p_trip;
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;
  delete from public.bus_group_trip_members m
   where m.trip_id = p_trip and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_bus_group_trip(uuid)
  from public, anon;
grant execute on function public.leave_bus_group_trip(uuid)
  to authenticated;

create or replace function public.add_bus_group_trip_note(
  p_trip uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.bus_group_trip_board_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_bus_group_trip_member(p_trip, v_me)
     or exists (select 1 from public.bus_group_trips t
        where t.id = p_trip and t.cancelled_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.bus_group_trip_notes
    (trip_id, user_id, body)
  values (p_trip, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('bus_group_trip_notes');
  perform public.bump_daily_stat('bus_group_trip_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_bus_group_trip_note(uuid, text) from public, anon;
grant execute on function
  public.add_bus_group_trip_note(uuid, text) to authenticated;

-- Deleting your own note always works.
create or replace function public.delete_bus_group_trip_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.bus_group_trip_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_bus_group_trip_note(uuid)
  from public, anon;
grant execute on function
  public.delete_bus_group_trip_note(uuid) to authenticated;

create or replace function public.admin_bus_group_trip_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'tripBoardViews',
      public.lifetime_stat('bus_group_trip_board_views'),
    'tripBoardViewsToday',
      public.daily_stat('bus_group_trip_board_views'),
    'tripsCreated',
      public.lifetime_stat('bus_group_trips_created'),
    'tripsCreatedToday',
      public.daily_stat('bus_group_trips_created'),
    'tripsUpcomingNow', (select count(*)
      from public.bus_group_trips t
      where t.cancelled_at is null
        and ((t.trip_date + t.trip_time)
             at time zone 'Asia/Kolkata') >= now()),
    'tripMembersNow', (select count(*)
      from public.bus_group_trip_members),
    'tripJoins', public.lifetime_stat('bus_group_trip_joins'),
    'tripJoinsToday', public.daily_stat('bus_group_trip_joins'),
    'tripNotesNow', (select count(*)
      from public.bus_group_trip_notes),
    'tripNotesAdded',
      public.lifetime_stat('bus_group_trip_notes'));
end;
$$;
revoke all on function public.admin_bus_group_trip_stats()
  from public, anon;
grant execute on function public.admin_bus_group_trip_stats()
  to authenticated;

-- Copy contest diary: count-only, entry count clamped to
-- the person's real diary entries. Needs the diary on.
create or replace function
  public.coding_contest_diary_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_contest_diary_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'coding_contest_diary_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_contest_diary_copy_enabled()
  from public, anon, authenticated;

-- Same diary read as v546, plus whether copying is on so
-- the button stays honest if Admin toggles it mid-session.
create or replace function public.my_coding_contest_diary(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_contest_diary_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'entries', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'coding_contest_diary_views');
    perform public.bump_daily_stat('coding_contest_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.coding_contest_diary_copy_enabled(),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'platform', d.platform, 'name', d.name,
        'date', d.contest_date, 'solved', d.solved,
        'rankChange', d.rank_change, 'note', d.note)
        order by d.contest_date desc, d.created_at desc)
      from public.coding_contest_diary d
      where d.user_id = v_me), '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_contest_diary(boolean)
  from public, anon;
grant execute on function public.my_coding_contest_diary(boolean)
  to authenticated;

create or replace function
  public.record_coding_contest_diary_copy(p_count integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
  v_count integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_contest_diary_copy_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_real
    from public.coding_contest_diary d where d.user_id = v_me;
  v_count := least(greatest(coalesce(p_count, 0), 0), v_real);
  if v_count < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_contest_diary_copies');
  perform public.bump_daily_stat('coding_contest_diary_copies');
  perform public.bump_lifetime_stat(
    'coding_contest_diary_copy_entries', v_count);
  return jsonb_build_object('ok', true, 'entries', v_count);
end;
$$;
revoke all on function
  public.record_coding_contest_diary_copy(integer)
  from public, anon;
grant execute on function
  public.record_coding_contest_diary_copy(integer)
  to authenticated;

create or replace function
  public.admin_coding_contest_diary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestDiaryCopies',
      public.lifetime_stat('coding_contest_diary_copies'),
    'contestDiaryCopiesToday',
      public.daily_stat('coding_contest_diary_copies'),
    'contestDiaryCopyEntries',
      public.lifetime_stat('coding_contest_diary_copy_entries'));
end;
$$;
revoke all on function
  public.admin_coding_contest_diary_copy_stats()
  from public, anon;
grant execute on function
  public.admin_coding_contest_diary_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
