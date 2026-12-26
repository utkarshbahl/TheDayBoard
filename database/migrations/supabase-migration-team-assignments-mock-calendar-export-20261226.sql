-- Academics team assignment board (v574 BIG) + Placements
-- mock interview calendar export (v574 SMALL). A team
-- assignment (subject/title/due date/note) is created by
-- its owner, who adds members by @username (existing
-- profiles only) and can edit/delete it and remove
-- members; members can leave. Subtasks carry an optional
-- assignee (members only), an optional due date and a
-- planned/doing/done status; members comment in plain
-- text. Member-only RLS on the assignment, members,
-- subtasks and comments; every write is RPC-only with
-- role checks. Distinct from the personal assignment
-- tracker. No reminders/notifications, no ratings, no
-- public counts. The calendar export downloads your own
-- accepted, upcoming mock interview as an .ics file on
-- your device (no reminder alarms); only a count of real
-- exports is recorded, checked server-side against your
-- own accepted interview with a future date/time.
-- Lifetime counters only grow. Labels/bounds mirror
-- ACADEMICS.teamAssignments and
-- PLACEMENTS.mockInterview.calendarExport in config.js.

insert into public.site_settings (key, value) values
  ('team_assignments_enabled', 'true'),
  ('placements_mock_interview_calendar_export_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('team_assignment_views', 0),
  ('team_assignments_created', 0),
  ('team_assignment_members_added', 0),
  ('team_assignment_subtasks_added', 0),
  ('team_assignment_subtasks_done', 0),
  ('team_assignment_comments_added', 0),
  ('placement_mock_interview_calendar_exports', 0)
on conflict (stat_key) do nothing;

create table if not exists public.team_assignments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id)
    on delete cascade,
  subject text not null
    check (char_length(trim(subject)) between 1 and 80),
  title text not null
    check (char_length(trim(title)) between 1 and 160),
  due_on date not null,
  note text not null default ''
    check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists team_assignments_owner_idx
  on public.team_assignments (owner_id, due_on);

create table if not exists public.team_assignment_members (
  assignment_id uuid not null
    references public.team_assignments (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  is_owner boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (assignment_id, user_id)
);
create index if not exists team_assignment_members_user_idx
  on public.team_assignment_members (user_id);

create table if not exists public.team_assignment_subtasks (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null
    references public.team_assignments (id)
    on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 200),
  assignee_id uuid references auth.users (id)
    on delete set null,
  due_on date,
  status text not null default 'planned' check (status in (
    'planned', 'doing', 'done')),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists team_assignment_subtasks_idx
  on public.team_assignment_subtasks
    (assignment_id, created_at, id);

create table if not exists public.team_assignment_comments (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null
    references public.team_assignments (id)
    on delete cascade,
  author_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null
    check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists team_assignment_comments_idx
  on public.team_assignment_comments
    (assignment_id, created_at, id);

-- Membership check for RLS policies (security definer so
-- the members table policy cannot recurse). Signed-in
-- people may execute it; it only answers about themselves.
create or replace function
  public.is_team_assignment_member(p_assignment uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.team_assignment_members m
    where m.assignment_id = p_assignment
      and m.user_id = (select auth.uid()));
$$;
revoke all on function
  public.is_team_assignment_member(uuid)
  from public, anon;
grant execute on function
  public.is_team_assignment_member(uuid)
  to authenticated;

alter table public.team_assignments
  enable row level security;
revoke all on public.team_assignments
  from public, anon, authenticated;
grant select on public.team_assignments to authenticated;
drop policy if exists "Team assignment members only"
  on public.team_assignments;
create policy "Team assignment members only"
  on public.team_assignments
  for select to authenticated
  using (public.is_team_assignment_member(id));

alter table public.team_assignment_members
  enable row level security;
revoke all on public.team_assignment_members
  from public, anon, authenticated;
grant select on public.team_assignment_members
  to authenticated;
drop policy if exists "Team assignment member list members only"
  on public.team_assignment_members;
create policy "Team assignment member list members only"
  on public.team_assignment_members
  for select to authenticated
  using (public.is_team_assignment_member(assignment_id));

alter table public.team_assignment_subtasks
  enable row level security;
revoke all on public.team_assignment_subtasks
  from public, anon, authenticated;
grant select on public.team_assignment_subtasks
  to authenticated;
drop policy if exists "Team assignment subtasks members only"
  on public.team_assignment_subtasks;
create policy "Team assignment subtasks members only"
  on public.team_assignment_subtasks
  for select to authenticated
  using (public.is_team_assignment_member(assignment_id));

alter table public.team_assignment_comments
  enable row level security;
revoke all on public.team_assignment_comments
  from public, anon, authenticated;
grant select on public.team_assignment_comments
  to authenticated;
drop policy if exists "Team assignment comments members only"
  on public.team_assignment_comments;
create policy "Team assignment comments members only"
  on public.team_assignment_comments
  for select to authenticated
  using (public.is_team_assignment_member(assignment_id));

create or replace function public.team_assignments_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'team_assignments_enabled'
      and value = 'false');
$$;
revoke all on function public.team_assignments_enabled()
  from public, anon, authenticated;

create or replace function
  public.placement_mock_interview_calendar_export_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placement_mock_interview_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_mock_interview_calendar_export_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placement_mock_interview_calendar_export_enabled()
  from public, anon, authenticated;

-- Team assignments you belong to only, with members,
-- subtasks and comments attached.
create or replace function public.my_team_assignments(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.team_assignments_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'team_assignment_views');
    perform public.bump_daily_stat('team_assignment_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id,
               'subject', a.subject,
               'title', a.title,
               'dueOn', a.due_on,
               'note', a.note,
               'isOwner', a.owner_id = v_me,
               'ownerUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = a.owner_id), ''),
               'createdAt', a.created_at,
               'updatedAt', a.updated_at,
               'members', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'username', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = m.user_id), ''),
                          'isOwner', m.is_owner,
                          'isMe', m.user_id = v_me)
                        order by m.is_owner desc,
                          m.joined_at, m.user_id)
                 from public.team_assignment_members m
                 where m.assignment_id = a.id), '[]'::jsonb),
               'subtasks', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', s.id,
                          'title', s.title,
                          'assigneeUsername', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = s.assignee_id), ''),
                          'dueOn', s.due_on,
                          'status', s.status,
                          'isCreator', s.created_by = v_me,
                          'createdAt', s.created_at)
                        order by s.created_at, s.id)
                 from public.team_assignment_subtasks s
                 where s.assignment_id = a.id), '[]'::jsonb),
               'comments', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', c.id,
                          'username', coalesce((
                            select p.username
                            from public.user_profiles p
                            where p.id = c.author_id), ''),
                          'isMe', c.author_id = v_me,
                          'body', c.body,
                          'createdAt', c.created_at)
                        order by c.created_at, c.id)
                 from public.team_assignment_comments c
                 where c.assignment_id = a.id), '[]'::jsonb))
             order by a.due_on, a.created_at, a.id)
      from public.team_assignments a
      where exists (
        select 1 from public.team_assignment_members m
        where m.assignment_id = a.id and m.user_id = v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_team_assignments(boolean)
  from public, anon;
grant execute on function public.my_team_assignments(boolean)
  to authenticated;

create or replace function public.create_team_assignment(
  p_subject text, p_title text, p_due_on date, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null
      or not public.team_assignments_enabled()
      or char_length(trim(coalesce(p_subject, '')))
           not between 1 and 80
      or char_length(trim(coalesce(p_title, '')))
           not between 1 and 160
      or p_due_on is null
      or char_length(coalesce(p_note, '')) > 1000
      or (select count(*) from public.team_assignments
          where owner_id = v_me) >= 50 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.team_assignments (
    owner_id, subject, title, due_on, note)
  values (v_me, trim(p_subject), trim(p_title), p_due_on,
    trim(coalesce(p_note, '')))
  returning id into v_id;
  insert into public.team_assignment_members (
    assignment_id, user_id, is_owner)
  values (v_id, v_me, true);
  perform public.bump_lifetime_stat(
    'team_assignments_created');
  perform public.bump_daily_stat('team_assignments_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_team_assignment(
  text, text, date, text) from public, anon;
grant execute on function public.create_team_assignment(
  text, text, date, text) to authenticated;

-- Owner-only edit.
create or replace function public.update_team_assignment(
  p_assignment uuid, p_subject text, p_title text,
  p_due_on date, p_note text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_updated integer;
begin
  if (select auth.uid()) is null
      or not public.team_assignments_enabled()
      or char_length(trim(coalesce(p_subject, '')))
           not between 1 and 80
      or char_length(trim(coalesce(p_title, '')))
           not between 1 and 160
      or p_due_on is null
      or char_length(coalesce(p_note, '')) > 1000 then
    return jsonb_build_object('ok', false);
  end if;
  update public.team_assignments
  set subject = trim(p_subject), title = trim(p_title),
      due_on = p_due_on, note = trim(coalesce(p_note, '')),
      updated_at = now()
  where id = p_assignment
    and owner_id = (select auth.uid());
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.update_team_assignment(
  uuid, text, text, date, text) from public, anon;
grant execute on function public.update_team_assignment(
  uuid, text, text, date, text) to authenticated;

-- Owner-only delete; always works, even when off.
create or replace function public.delete_team_assignment(
  p_assignment uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_deleted integer;
begin
  if (select auth.uid()) is null then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.team_assignments
  where id = p_assignment
    and owner_id = (select auth.uid());
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_team_assignment(uuid)
  from public, anon;
grant execute on function public.delete_team_assignment(uuid)
  to authenticated;

-- Owner adds a member by @username (existing profiles).
create or replace function
  public.add_team_assignment_member(
    p_assignment uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_user uuid;
  v_username text;
begin
  if v_me is null
      or not public.team_assignments_enabled()
      or char_length(regexp_replace(
           trim(coalesce(p_username, '')), '^@+', ''))
           not between 1 and 40
      or not exists (
        select 1 from public.team_assignments a
        where a.id = p_assignment and a.owner_id = v_me)
      or (select count(*)
          from public.team_assignment_members
          where assignment_id = p_assignment) >= 30 then
    return jsonb_build_object('ok', false);
  end if;
  select p.id, p.username into v_user, v_username
  from public.user_profiles p
  where lower(p.username) = lower(regexp_replace(
    trim(p_username), '^@+', ''))
  limit 1;
  if v_user is null or exists (
      select 1 from public.team_assignment_members m
      where m.assignment_id = p_assignment
        and m.user_id = v_user) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.team_assignment_members (
    assignment_id, user_id, is_owner)
  values (p_assignment, v_user, false);
  update public.team_assignments set updated_at = now()
  where id = p_assignment;
  perform public.bump_lifetime_stat(
    'team_assignment_members_added');
  perform public.bump_daily_stat(
    'team_assignment_members_added');
  return jsonb_build_object('ok', true,
    'username', v_username);
end;
$$;
revoke all on function public.add_team_assignment_member(
  uuid, text) from public, anon;
grant execute on function public.add_team_assignment_member(
  uuid, text) to authenticated;

-- Owner removes a member (never the owner); their
-- subtasks become unassigned.
create or replace function
  public.remove_team_assignment_member(
    p_assignment uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_user uuid;
begin
  if v_me is null
      or not public.team_assignments_enabled()
      or not exists (
        select 1 from public.team_assignments a
        where a.id = p_assignment and a.owner_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select p.id into v_user from public.user_profiles p
  where lower(p.username) = lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''))
  limit 1;
  if v_user is null or v_user = v_me or not exists (
      select 1 from public.team_assignment_members m
      where m.assignment_id = p_assignment
        and m.user_id = v_user and not m.is_owner) then
    return jsonb_build_object('ok', false);
  end if;
  update public.team_assignment_subtasks
  set assignee_id = null, updated_at = now()
  where assignment_id = p_assignment
    and assignee_id = v_user;
  delete from public.team_assignment_members
  where assignment_id = p_assignment and user_id = v_user;
  update public.team_assignments set updated_at = now()
  where id = p_assignment;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.remove_team_assignment_member(
  uuid, text) from public, anon;
grant execute on function
  public.remove_team_assignment_member(uuid, text)
  to authenticated;

-- A member (not the owner) leaves; their subtasks become
-- unassigned. Always works, even when off.
create or replace function public.leave_team_assignment(
  p_assignment uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.team_assignment_members
  where assignment_id = p_assignment and user_id = v_me
    and not is_owner;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  update public.team_assignment_subtasks
  set assignee_id = null, updated_at = now()
  where assignment_id = p_assignment and assignee_id = v_me;
  update public.team_assignments set updated_at = now()
  where id = p_assignment;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.leave_team_assignment(uuid)
  from public, anon;
grant execute on function public.leave_team_assignment(uuid)
  to authenticated;

-- Any member adds a subtask; the assignee, when given,
-- must be a member of this assignment.
create or replace function
  public.add_team_assignment_subtask(
    p_assignment uuid, p_title text,
    p_assignee_username text, p_due_on date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_assignee uuid;
  v_id uuid;
begin
  if v_me is null
      or not public.team_assignments_enabled()
      or char_length(trim(coalesce(p_title, '')))
           not between 1 and 200
      or not public.is_team_assignment_member(p_assignment)
      or (select count(*)
          from public.team_assignment_subtasks
          where assignment_id = p_assignment) >= 100 then
    return jsonb_build_object('ok', false);
  end if;
  if char_length(trim(coalesce(p_assignee_username, ''))) > 0
  then
    select p.id into v_assignee from public.user_profiles p
    where lower(p.username) = lower(regexp_replace(
      trim(p_assignee_username), '^@+', ''))
    limit 1;
    if v_assignee is null or not exists (
        select 1 from public.team_assignment_members m
        where m.assignment_id = p_assignment
          and m.user_id = v_assignee) then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  insert into public.team_assignment_subtasks (
    assignment_id, title, assignee_id, due_on, created_by)
  values (p_assignment, trim(p_title), v_assignee, p_due_on,
    v_me)
  returning id into v_id;
  update public.team_assignments set updated_at = now()
  where id = p_assignment;
  perform public.bump_lifetime_stat(
    'team_assignment_subtasks_added');
  perform public.bump_daily_stat(
    'team_assignment_subtasks_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_team_assignment_subtask(
  uuid, text, text, date) from public, anon;
grant execute on function public.add_team_assignment_subtask(
  uuid, text, text, date) to authenticated;

-- Any member moves a subtask between planned/doing/done.
create or replace function
  public.set_team_assignment_subtask_status(
    p_subtask uuid, p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.team_assignment_subtasks%rowtype;
begin
  if v_me is null
      or not public.team_assignments_enabled()
      or coalesce(p_status, '') not in (
        'planned', 'doing', 'done') then
    return jsonb_build_object('ok', false);
  end if;
  select * into v_row from public.team_assignment_subtasks
  where id = p_subtask for update;
  if v_row.id is null or v_row.status = p_status
      or not exists (
        select 1 from public.team_assignment_members m
        where m.assignment_id = v_row.assignment_id
          and m.user_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  update public.team_assignment_subtasks
  set status = p_status, updated_at = now()
  where id = p_subtask;
  update public.team_assignments set updated_at = now()
  where id = v_row.assignment_id;
  if p_status = 'done' then
    perform public.bump_lifetime_stat(
      'team_assignment_subtasks_done');
    perform public.bump_daily_stat(
      'team_assignment_subtasks_done');
  end if;
  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;
revoke all on function
  public.set_team_assignment_subtask_status(uuid, text)
  from public, anon;
grant execute on function
  public.set_team_assignment_subtask_status(uuid, text)
  to authenticated;

-- The subtask creator or the assignment owner deletes it.
create or replace function
  public.delete_team_assignment_subtask(p_subtask uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null
      or not public.team_assignments_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.team_assignment_subtasks s
  where s.id = p_subtask
    and (s.created_by = v_me or exists (
      select 1 from public.team_assignments a
      where a.id = s.assignment_id and a.owner_id = v_me));
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_team_assignment_subtask(uuid)
  from public, anon;
grant execute on function
  public.delete_team_assignment_subtask(uuid)
  to authenticated;

create or replace function
  public.add_team_assignment_comment(
    p_assignment uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null
      or not public.team_assignments_enabled()
      or char_length(trim(coalesce(p_body, '')))
           not between 1 and 1000
      or not public.is_team_assignment_member(p_assignment)
      or (select count(*)
          from public.team_assignment_comments
          where assignment_id = p_assignment) >= 500 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.team_assignment_comments (
    assignment_id, author_id, body)
  values (p_assignment, v_me, trim(p_body))
  returning id into v_id;
  update public.team_assignments set updated_at = now()
  where id = p_assignment;
  perform public.bump_lifetime_stat(
    'team_assignment_comments_added');
  perform public.bump_daily_stat(
    'team_assignment_comments_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_team_assignment_comment(
  uuid, text) from public, anon;
grant execute on function public.add_team_assignment_comment(
  uuid, text) to authenticated;

-- Your own comment, or any comment as the owner.
create or replace function
  public.delete_team_assignment_comment(p_comment uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null
      or not public.team_assignments_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  delete from public.team_assignment_comments c
  where c.id = p_comment
    and (c.author_id = v_me or exists (
      select 1 from public.team_assignments a
      where a.id = c.assignment_id and a.owner_id = v_me));
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_team_assignment_comment(uuid)
  from public, anon;
grant execute on function
  public.delete_team_assignment_comment(uuid)
  to authenticated;

create or replace function
  public.admin_team_assignment_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'teamAssignmentViews', public.lifetime_stat(
      'team_assignment_views'),
    'teamAssignmentViewsToday', public.daily_stat(
      'team_assignment_views'),
    'teamAssignmentsNow', (select count(*)
      from public.team_assignments),
    'teamAssignmentMembersNow', (select count(*)
      from public.team_assignment_members),
    'teamAssignmentSubtasksNow', (select count(*)
      from public.team_assignment_subtasks),
    'teamAssignmentSubtasksDoneNow', (select count(*)
      from public.team_assignment_subtasks
      where status = 'done'),
    'teamAssignmentCommentsNow', (select count(*)
      from public.team_assignment_comments),
    'teamAssignmentsCreated', public.lifetime_stat(
      'team_assignments_created'),
    'teamAssignmentsCreatedToday', public.daily_stat(
      'team_assignments_created'),
    'teamAssignmentMembersAdded', public.lifetime_stat(
      'team_assignment_members_added'),
    'teamAssignmentSubtasksAdded', public.lifetime_stat(
      'team_assignment_subtasks_added'),
    'teamAssignmentSubtasksDone', public.lifetime_stat(
      'team_assignment_subtasks_done'),
    'teamAssignmentCommentsAdded', public.lifetime_stat(
      'team_assignment_comments_added'));
end;
$$;
revoke all on function public.admin_team_assignment_stats()
  from public, anon;
grant execute on function public.admin_team_assignment_stats()
  to authenticated;

-- Mock interview read also says whether the calendar
-- export is on (function recreated from v573 with that
-- one field added). Interviews you are part of only,
-- with ONLY your own feedback and next steps attached.
create or replace function public.my_placement_mock_interviews(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placement_mock_interview_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'placement_mock_interview_views');
    perform public.bump_daily_stat(
      'placement_mock_interview_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'calendarExportEnabled',
      public.placement_mock_interview_calendar_export_enabled(),
    'interviews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id,
               'company', i.company,
               'topic', i.topic,
               'preferredAt', i.preferred_at,
               'windowText', i.window_text,
               'focus', i.focus,
               'note', i.note,
               'status', i.status,
               'isRequester', i.requester_id = v_me,
               'isInvitee', i.invitee_id = v_me,
               'requesterUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.requester_id), ''),
               'inviteeUsername', coalesce((
                 select p.username from public.user_profiles p
                 where p.id = i.invitee_id), ''),
               'createdAt', i.created_at,
               'updatedAt', i.updated_at,
               'myFeedback', coalesce((
                 select f.body
                 from public.placement_mock_interview_feedback f
                 where f.interview_id = i.id
                   and f.author_id = v_me), ''),
               'myNextSteps', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', s.id, 'title', s.title,
                          'done', s.done,
                          'createdAt', s.created_at)
                        order by s.created_at, s.id)
                 from public.placement_mock_interview_next_steps s
                 where s.interview_id = i.id
                   and s.author_id = v_me), '[]'::jsonb))
             order by i.updated_at desc, i.created_at desc)
      from public.placement_mock_interviews i
      where i.requester_id = v_me or i.invitee_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_mock_interviews(boolean)
  from public, anon;
grant execute on function
  public.my_placement_mock_interviews(boolean)
  to authenticated;

-- Count one calendar export, checked server-side: your
-- own accepted mock interview with a future date/time.
-- Nothing about the interview is recorded.
create or replace function
  public.record_placement_mock_interview_calendar_export(
    p_interview uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .placement_mock_interview_calendar_export_enabled()
      or not exists (
        select 1 from public.placement_mock_interviews i
        where i.id = p_interview
          and (i.requester_id = v_me or i.invitee_id = v_me)
          and i.status = 'accepted'
          and i.preferred_at is not null
          and i.preferred_at > now()) then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_mock_interview_calendar_exports');
  perform public.bump_daily_stat(
    'placement_mock_interview_calendar_exports');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_mock_interview_calendar_export(uuid)
  from public, anon;
grant execute on function
  public.record_placement_mock_interview_calendar_export(uuid)
  to authenticated;

create or replace function
  public.admin_placement_mock_interview_calendar_export_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'mockInterviewCalendarExports', public.lifetime_stat(
      'placement_mock_interview_calendar_exports'),
    'mockInterviewCalendarExportsToday', public.daily_stat(
      'placement_mock_interview_calendar_exports'));
end;
$$;
revoke all on function
  public.admin_placement_mock_interview_calendar_export_stats()
  from public, anon;
grant execute on function
  public.admin_placement_mock_interview_calendar_export_stats()
  to authenticated;
