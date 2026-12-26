-- Clubs group event crew (v550 BIG) + Laundry copy wash
-- plan (v550 SMALL). A crew per club event: create for a
-- club event, join by code, each member picks a role, the
-- crew keeps a shared tasks checklist (assigned by
-- @username, ticked done) and notes. Member-only reads
-- (RLS), RPC-only writes, no alerts; Admin sees counts
-- only, no public counts. Copying a wash plan is
-- clipboard-only on the device; the server records counts
-- from the real group after a membership check, never the
-- text. Lifetime counters only ever grow. Labels/limits
-- mirror CLUBS.eventCrew and LAUNDRY.groupWash.copy in
-- config.js.

insert into public.site_settings (key, value) values
  ('clubs_event_crew_enabled', 'true'),
  ('laundry_group_wash_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('clubs_event_crew_views', 0),
  ('clubs_event_crews_created', 0),
  ('clubs_event_crew_joins', 0),
  ('clubs_event_crew_role_sets', 0),
  ('clubs_event_crew_tasks_added', 0),
  ('clubs_event_crew_notes', 0),
  ('laundry_group_wash_copies', 0),
  ('laundry_group_wash_copy_members', 0),
  ('laundry_group_wash_copy_loads', 0),
  ('laundry_group_wash_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_event_crews (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  club_slug text not null
    check (club_slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  title text not null check (char_length(title) between 1 and 80),
  event_date date not null,
  event_time time,
  place text check (place is null
    or char_length(place) between 1 and 80),
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.club_event_crew_members (
  crew_id uuid not null
    references public.club_event_crews (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  role text check (role in
    ('Lead', 'Design', 'Tech', 'Social media',
     'Logistics', 'Sponsorship', 'Photography', 'Volunteer')),
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);
create index if not exists club_event_crew_members_user_idx
  on public.club_event_crew_members (user_id, crew_id);
create table if not exists public.club_event_crew_tasks (
  id uuid primary key default gen_random_uuid(),
  crew_id uuid not null
    references public.club_event_crews (id) on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  assignee_id uuid references auth.users (id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists club_event_crew_tasks_crew_idx
  on public.club_event_crew_tasks (crew_id, created_at);
create table if not exists public.club_event_crew_notes (
  id uuid primary key default gen_random_uuid(),
  crew_id uuid not null
    references public.club_event_crews (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists club_event_crew_notes_crew_idx
  on public.club_event_crew_notes (crew_id, created_at);

create or replace function public.clubs_event_crew_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_event_crew_enabled' and value = 'false');
$$;
revoke all on function public.clubs_event_crew_enabled()
  from public, anon, authenticated;

create or replace function public.is_club_event_crew_member(
  p_crew uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.club_event_crew_members
    where crew_id = p_crew and user_id = p_user);
$$;
revoke all on function
  public.is_club_event_crew_member(uuid, uuid)
  from public, anon, authenticated;

-- Upcoming = not cancelled and the event moment (date plus
-- optional time, IST) has not passed.
create or replace function public.club_event_crew_upcoming(
  p_crew uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.club_event_crews t
    where t.id = p_crew and t.cancelled_at is null
      and ((t.event_date
             + coalesce(t.event_time, time '23:59'))
           at time zone 'Asia/Kolkata') >= now());
$$;
revoke all on function public.club_event_crew_upcoming(uuid)
  from public, anon, authenticated;

alter table public.club_event_crews enable row level security;
alter table public.club_event_crew_members
  enable row level security;
alter table public.club_event_crew_tasks
  enable row level security;
alter table public.club_event_crew_notes
  enable row level security;
revoke all on public.club_event_crews
  from public, anon, authenticated;
revoke all on public.club_event_crew_members
  from public, anon, authenticated;
revoke all on public.club_event_crew_tasks
  from public, anon, authenticated;
revoke all on public.club_event_crew_notes
  from public, anon, authenticated;
grant select on public.club_event_crews to authenticated;
grant select on public.club_event_crew_members to authenticated;
grant select on public.club_event_crew_tasks to authenticated;
grant select on public.club_event_crew_notes to authenticated;
drop policy if exists "Event crew members only"
  on public.club_event_crews;
create policy "Event crew members only"
  on public.club_event_crews for select to authenticated
  using (public.is_club_event_crew_member(
    id, (select auth.uid())));
drop policy if exists "Event crew members only"
  on public.club_event_crew_members;
create policy "Event crew members only"
  on public.club_event_crew_members for select to authenticated
  using (public.is_club_event_crew_member(
    crew_id, (select auth.uid())));
drop policy if exists "Event crew members only"
  on public.club_event_crew_tasks;
create policy "Event crew members only"
  on public.club_event_crew_tasks for select to authenticated
  using (public.is_club_event_crew_member(
    crew_id, (select auth.uid())));
drop policy if exists "Event crew members only"
  on public.club_event_crew_notes;
create policy "Event crew members only"
  on public.club_event_crew_notes for select to authenticated
  using (public.is_club_event_crew_member(
    crew_id, (select auth.uid())));

create or replace function public.my_club_event_crews(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('enabled', false,
      'crews', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('clubs_event_crew_views');
    perform public.bump_daily_stat('clubs_event_crew_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'crews', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'clubSlug', t.club_slug,
        'title', t.title, 'date', t.event_date,
        'time', case when t.event_time is null then null
          else to_char(t.event_time, 'HH24:MI') end,
        'place', t.place,
        'isCreator', t.created_by = v_me,
        'myRole', (select m.role
          from public.club_event_crew_members m
          where m.crew_id = t.id and m.user_id = v_me),
        'status', case
          when t.cancelled_at is not null then 'cancelled'
          when public.club_event_crew_upcoming(t.id)
            then 'upcoming'
          else 'past' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'role', m.role) order by m.joined_at)
          from public.club_event_crew_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.crew_id = t.id), '[]'::jsonb),
        'tasks', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', k.id, 'title', k.title, 'done', k.done,
            'isMine', k.created_by = v_me,
            'assigneeUsername', p.username)
            order by k.done, k.created_at)
          from public.club_event_crew_tasks k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.crew_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.club_event_crew_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.crew_id = t.id), '[]'::jsonb))
        order by t.event_date, t.event_time nulls last)
      from public.club_event_crews t
      where public.is_club_event_crew_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_club_event_crews(boolean)
  from public, anon;
grant execute on function public.my_club_event_crews(boolean)
  to authenticated;

create or replace function public.create_club_event_crew(
  p_club_slug text, p_title text, p_event_date date,
  p_event_time time default null, p_place text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_title text := trim(coalesce(p_title, ''));
  v_place text := nullif(trim(coalesce(p_place, '')), '');
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_club_slug, '') !~ '^[a-z0-9][a-z0-9-]{0,79}$'
     or char_length(v_title) not between 1 and 80
     or p_event_date is null
     or p_event_date < v_today or p_event_date > v_today + 366
     or (v_place is not null
         and char_length(v_place) > 80) then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.club_event_crews
        (code, created_by, club_slug, title, event_date,
         event_time, place)
      values (v_code, v_me, p_club_slug, v_title,
        p_event_date, p_event_time, v_place)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.club_event_crew_members (crew_id, user_id)
  values (v_id, v_me);
  perform public.bump_lifetime_stat('clubs_event_crews_created');
  perform public.bump_daily_stat('clubs_event_crews_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_club_event_crew(
  text, text, date, time, text) from public, anon;
grant execute on function public.create_club_event_crew(
  text, text, date, time, text) to authenticated;

create or replace function public.join_club_event_crew(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_crew public.club_event_crews%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_crew from public.club_event_crews t
   where t.code = upper(trim(coalesce(p_code, '')))
     and public.club_event_crew_upcoming(t.id);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_club_event_crew_member(v_crew.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.club_event_crew_members m
   where m.crew_id = v_crew.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.club_event_crew_members (crew_id, user_id)
  values (v_crew.id, v_me)
  on conflict (crew_id, user_id) do nothing;
  perform public.bump_lifetime_stat('clubs_event_crew_joins');
  perform public.bump_daily_stat('clubs_event_crew_joins');
  return jsonb_build_object('ok', true, 'id', v_crew.id);
end;
$$;
revoke all on function public.join_club_event_crew(text)
  from public, anon;
grant execute on function public.join_club_event_crew(text)
  to authenticated;

create or replace function public.set_club_event_crew_role(
  p_crew uuid, p_role text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_role not in ('Lead', 'Design', 'Tech', 'Social media',
       'Logistics', 'Sponsorship', 'Photography', 'Volunteer')
     or not public.club_event_crew_upcoming(p_crew) then
    return jsonb_build_object('ok', false);
  end if;
  update public.club_event_crew_members m set role = p_role
   where m.crew_id = p_crew and m.user_id = v_me;
  get diagnostics v_updated = row_count;
  if v_updated < 1 then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat('clubs_event_crew_role_sets');
  perform public.bump_daily_stat('clubs_event_crew_role_sets');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.set_club_event_crew_role(uuid, text) from public, anon;
grant execute on function
  public.set_club_event_crew_role(uuid, text) to authenticated;

-- Add a task, optionally assigned to a crew member by
-- @username (resolved server-side; non-members rejected).
create or replace function public.add_club_event_crew_task(
  p_crew uuid, p_title text, p_assignee text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_assignee uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 120
     or not public.is_club_event_crew_member(p_crew, v_me)
     or not public.club_event_crew_upcoming(p_crew) then
    return jsonb_build_object('ok', false);
  end if;
  if nullif(trim(coalesce(p_assignee, '')), '') is not null then
    select m.user_id into v_assignee
      from public.club_event_crew_members m
      join public.user_profiles p on p.id = m.user_id
     where m.crew_id = p_crew
       and lower(p.username) = lower(trim(
         replace(p_assignee, '@', '')));
    if v_assignee is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  insert into public.club_event_crew_tasks
    (crew_id, created_by, assignee_id, title)
  values (p_crew, v_me, v_assignee, v_title)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'clubs_event_crew_tasks_added');
  perform public.bump_daily_stat('clubs_event_crew_tasks_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_club_event_crew_task(uuid, text, text)
  from public, anon;
grant execute on function
  public.add_club_event_crew_task(uuid, text, text)
  to authenticated;

-- Any crew member can tick a task done/undone.
create or replace function public.set_club_event_crew_task_done(
  p_task uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.club_event_crew_tasks k
     set done = coalesce(p_done, false)
   where k.id = p_task
     and public.is_club_event_crew_member(k.crew_id, v_me)
     and public.club_event_crew_upcoming(k.crew_id);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_club_event_crew_task_done(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_club_event_crew_task_done(uuid, boolean)
  to authenticated;

-- Deleting a task you added (or any task, for the crew
-- creator) always works.
create or replace function public.delete_club_event_crew_task(
  p_task uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.club_event_crew_tasks k
   where k.id = p_task
     and (k.created_by = v_me or exists (
       select 1 from public.club_event_crews t
        where t.id = k.crew_id and t.created_by = v_me));
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_club_event_crew_task(uuid)
  from public, anon;
grant execute on function public.delete_club_event_crew_task(uuid)
  to authenticated;

-- Leaving always works; the creator cancels instead so the
-- crew stays on everyone's list as cancelled/past.
create or replace function public.leave_club_event_crew(
  p_crew uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.club_event_crews t where t.id = p_crew;
  if v_creator is null
     or not public.is_club_event_crew_member(p_crew, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.club_event_crews t
       set cancelled_at = coalesce(t.cancelled_at, now())
     where t.id = p_crew;
    return jsonb_build_object('ok', true, 'cancelled', true);
  end if;
  delete from public.club_event_crew_members m
   where m.crew_id = p_crew and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_club_event_crew(uuid)
  from public, anon;
grant execute on function public.leave_club_event_crew(uuid)
  to authenticated;

create or replace function public.add_club_event_crew_note(
  p_crew uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_club_event_crew_member(p_crew, v_me)
     or exists (select 1 from public.club_event_crews t
        where t.id = p_crew and t.cancelled_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.club_event_crew_notes
    (crew_id, user_id, body)
  values (p_crew, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('clubs_event_crew_notes');
  perform public.bump_daily_stat('clubs_event_crew_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_club_event_crew_note(uuid, text) from public, anon;
grant execute on function
  public.add_club_event_crew_note(uuid, text) to authenticated;

-- Deleting your own note always works.
create or replace function public.delete_club_event_crew_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.club_event_crew_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_club_event_crew_note(uuid)
  from public, anon;
grant execute on function public.delete_club_event_crew_note(uuid)
  to authenticated;

create or replace function public.admin_clubs_event_crew_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'eventCrewViews',
      public.lifetime_stat('clubs_event_crew_views'),
    'eventCrewViewsToday',
      public.daily_stat('clubs_event_crew_views'),
    'eventCrewsCreated',
      public.lifetime_stat('clubs_event_crews_created'),
    'eventCrewsCreatedToday',
      public.daily_stat('clubs_event_crews_created'),
    'eventCrewsUpcomingNow', (select count(*)
      from public.club_event_crews t
      where public.club_event_crew_upcoming(t.id)),
    'eventCrewMembersNow', (select count(*)
      from public.club_event_crew_members),
    'eventCrewJoins',
      public.lifetime_stat('clubs_event_crew_joins'),
    'eventCrewJoinsToday',
      public.daily_stat('clubs_event_crew_joins'),
    'eventCrewRoleSets',
      public.lifetime_stat('clubs_event_crew_role_sets'),
    'eventCrewTasksNow', (select count(*)
      from public.club_event_crew_tasks),
    'eventCrewTasksDoneNow', (select count(*)
      from public.club_event_crew_tasks where done),
    'eventCrewTasksAdded',
      public.lifetime_stat('clubs_event_crew_tasks_added'),
    'eventCrewNotesNow', (select count(*)
      from public.club_event_crew_notes),
    'eventCrewNotesAdded',
      public.lifetime_stat('clubs_event_crew_notes'));
end;
$$;
revoke all on function public.admin_clubs_event_crew_stats()
  from public, anon;
grant execute on function public.admin_clubs_event_crew_stats()
  to authenticated;

-- Copy wash plan: member-checked, count-only, members/
-- loads/notes counted from the real group. Needs the
-- group wash plan on.
create or replace function public.laundry_group_wash_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_group_wash_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'laundry_group_wash_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.laundry_group_wash_copy_enabled()
  from public, anon, authenticated;

-- Same wash-group read as v549, plus whether copying is on
-- so the button stays honest if Admin toggles mid-session.
create or replace function public.my_laundry_group_wash_plans(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'plans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'laundry_group_wash_views');
    perform public.bump_daily_stat('laundry_group_wash_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.laundry_group_wash_copy_enabled(),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'date', t.plan_date,
        'time', to_char(t.plan_time, 'HH24:MI'),
        'isCreator', t.created_by = v_me,
        'myLoadType', (select m.load_type
          from public.laundry_group_wash_members m
          where m.plan_id = t.id and m.user_id = v_me),
        'myToken', (select m.token
          from public.laundry_group_wash_members m
          where m.plan_id = t.id and m.user_id = v_me),
        'status', case
          when t.cancelled_at is not null then 'cancelled'
          when ((t.plan_date + t.plan_time)
                at time zone 'Asia/Kolkata') < now()
            then 'past'
          else 'upcoming' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'loadType', m.load_type, 'token', m.token)
            order by m.joined_at)
          from public.laundry_group_wash_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.plan_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at)
            order by n.created_at)
          from public.laundry_group_wash_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.plan_id = t.id), '[]'::jsonb))
        order by t.plan_date, t.plan_time)
      from public.laundry_group_wash_plans t
      where public.is_laundry_group_wash_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_laundry_group_wash_plans(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_group_wash_plans(boolean)
  to authenticated;

create or replace function public.record_laundry_group_wash_copy(
  p_plan uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_loads integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.laundry_group_wash_copy_enabled()
     or not public.is_laundry_group_wash_member(p_plan, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*), count(*) filter (where m.load_type is not null)
    into v_members, v_loads
    from public.laundry_group_wash_members m
   where m.plan_id = p_plan;
  select count(*) into v_notes
    from public.laundry_group_wash_notes n
   where n.plan_id = p_plan;
  perform public.bump_lifetime_stat('laundry_group_wash_copies');
  perform public.bump_daily_stat('laundry_group_wash_copies');
  perform public.bump_lifetime_stat(
    'laundry_group_wash_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'laundry_group_wash_copy_loads', v_loads);
  perform public.bump_lifetime_stat(
    'laundry_group_wash_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'loads', v_loads, 'notes', v_notes);
end;
$$;
revoke all on function
  public.record_laundry_group_wash_copy(uuid) from public, anon;
grant execute on function
  public.record_laundry_group_wash_copy(uuid) to authenticated;

create or replace function
  public.admin_laundry_group_wash_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupWashCopies',
      public.lifetime_stat('laundry_group_wash_copies'),
    'groupWashCopiesToday',
      public.daily_stat('laundry_group_wash_copies'),
    'groupWashCopyMembers',
      public.lifetime_stat('laundry_group_wash_copy_members'),
    'groupWashCopyLoads',
      public.lifetime_stat('laundry_group_wash_copy_loads'),
    'groupWashCopyNotes',
      public.lifetime_stat('laundry_group_wash_copy_notes'));
end;
$$;
revoke all on function
  public.admin_laundry_group_wash_copy_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_group_wash_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
