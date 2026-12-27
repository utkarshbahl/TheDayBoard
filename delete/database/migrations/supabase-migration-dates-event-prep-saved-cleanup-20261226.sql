-- Dates event prep (v600 BIG) + saved searches
-- cleanup (v600 SMALL). Event prep is the invite-only
-- sibling of the code-join dates group plan: create
-- linked to an official or your own personal date or
-- with a custom title/date, invite members by
-- @username (blocked pairs excluded, invitees see
-- basics only until they accept), prep tasks with an
-- assignee, due date and planned/doing/done status,
-- member comments, owner edit/close/remove members,
-- members leave, Mine/Joined/Completed + search in
-- the client. Member-only reads (RLS), RPC-only
-- writes, no reminders, no public counts, Admin
-- counts only. Cleanup deletes your own saved
-- searches repeating the same scope + normalised
-- query, keeping the first by your order. Lifetime
-- counters only grow. Limits mirror DATES.eventPrep
-- and SEARCH.saved.cleanup in scripts/config.js.

insert into public.site_settings (key, value) values
  ('dates_event_prep_enabled', 'true'),
  ('search_saved_cleanup_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('dates_event_prep_views', 0),
  ('dates_event_preps_created', 0),
  ('dates_event_prep_invites', 0),
  ('dates_event_prep_joins', 0),
  ('dates_event_prep_tasks_added', 0),
  ('dates_event_prep_comments_added', 0),
  ('saved_search_cleanup_uses', 0),
  ('saved_search_cleanup_removed', 0)
on conflict (stat_key) do nothing;

create table if not exists public.dates_event_preps (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id)
    on delete cascade,
  title text not null
    check (char_length(trim(title)) between 1 and 90),
  event_date date not null,
  source_kind text not null default 'manual'
    check (source_kind in ('manual', 'official', 'personal')),
  source_ref uuid,
  status text not null default 'open'
    check (status in ('open', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.dates_event_prep_members (
  prep_id uuid not null
    references public.dates_event_preps (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  status text not null default 'invited'
    check (status in ('invited', 'accepted', 'declined',
      'left', 'removed')),
  invited_by uuid references auth.users (id)
    on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (prep_id, user_id)
);
create index if not exists dates_event_prep_members_user_idx
  on public.dates_event_prep_members (user_id, prep_id);
create table if not exists public.dates_event_prep_tasks (
  id uuid primary key default gen_random_uuid(),
  prep_id uuid not null
    references public.dates_event_preps (id)
    on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  assignee_id uuid references auth.users (id)
    on delete set null,
  title text not null
    check (char_length(trim(title)) between 1 and 160),
  due_date date,
  status text not null default 'planned'
    check (status in ('planned', 'doing', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dates_event_prep_tasks_prep_idx
  on public.dates_event_prep_tasks (prep_id, created_at);
create table if not exists public.dates_event_prep_comments (
  id uuid primary key default gen_random_uuid(),
  prep_id uuid not null
    references public.dates_event_preps (id)
    on delete cascade,
  author_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null
    check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists
  dates_event_prep_comments_prep_idx
  on public.dates_event_prep_comments (prep_id, created_at);

create or replace function public.dates_event_prep_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_event_prep_enabled'
      and value = 'false');
$$;
revoke all on function public.dates_event_prep_enabled()
  from public, anon, authenticated;

create or replace function
  public.is_dates_event_prep_member(
    p_prep uuid, p_user uuid, p_accepted_only boolean)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.dates_event_prep_members
    where prep_id = p_prep and user_id = p_user
      and (case when p_accepted_only
        then status = 'accepted'
        else status in ('invited', 'accepted') end));
$$;
revoke all on function
  public.is_dates_event_prep_member(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function
  public.is_dates_event_prep_member(uuid, uuid, boolean)
  to authenticated;

create or replace function
  public.dates_event_prep_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a));
$$;
revoke all on function
  public.dates_event_prep_blocked(uuid, uuid)
  from public, anon, authenticated;

alter table public.dates_event_preps
  enable row level security;
alter table public.dates_event_prep_members
  enable row level security;
alter table public.dates_event_prep_tasks
  enable row level security;
alter table public.dates_event_prep_comments
  enable row level security;
revoke all on public.dates_event_preps
  from public, anon, authenticated;
revoke all on public.dates_event_prep_members
  from public, anon, authenticated;
revoke all on public.dates_event_prep_tasks
  from public, anon, authenticated;
revoke all on public.dates_event_prep_comments
  from public, anon, authenticated;
grant select on public.dates_event_preps to authenticated;
grant select on public.dates_event_prep_members
  to authenticated;
grant select on public.dates_event_prep_tasks
  to authenticated;
grant select on public.dates_event_prep_comments
  to authenticated;
drop policy if exists "Event prep members only"
  on public.dates_event_preps;
create policy "Event prep members only"
  on public.dates_event_preps for select to authenticated
  using (public.is_dates_event_prep_member(
    id, (select auth.uid()), false));
drop policy if exists "Event prep members only"
  on public.dates_event_prep_members;
create policy "Event prep members only"
  on public.dates_event_prep_members
  for select to authenticated
  using (public.is_dates_event_prep_member(
    prep_id, (select auth.uid()), true));
drop policy if exists "Event prep members only"
  on public.dates_event_prep_tasks;
create policy "Event prep members only"
  on public.dates_event_prep_tasks
  for select to authenticated
  using (public.is_dates_event_prep_member(
    prep_id, (select auth.uid()), true));
drop policy if exists "Event prep members only"
  on public.dates_event_prep_comments;
create policy "Event prep members only"
  on public.dates_event_prep_comments
  for select to authenticated
  using (public.is_dates_event_prep_member(
    prep_id, (select auth.uid()), true));

do $$
begin
  alter publication supabase_realtime
    add table public.dates_event_preps;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime
    add table public.dates_event_prep_members;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime
    add table public.dates_event_prep_tasks;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime
    add table public.dates_event_prep_comments;
exception when duplicate_object then null;
end $$;

create or replace function public.my_dates_event_preps(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_event_prep_enabled() then
    return jsonb_build_object('enabled', false,
      'preps', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'dates_event_prep_views');
    perform public.bump_daily_stat('dates_event_prep_views');
  end if;
  return jsonb_build_object('enabled', true, 'preps',
    coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title,
        'eventDate', t.event_date,
        'sourceKind', t.source_kind, 'status', t.status,
        'isOwner', t.owner_id = v_me,
        'ownerUsername', op.username,
        'myStatus', mine.status,
        'members', case when mine.status <> 'accepted'
          then '[]'::jsonb else coalesce((
          select jsonb_agg(jsonb_build_object(
              'username', p.username, 'status', m.status,
              'isMe', m.user_id = v_me,
              'isOwner', m.user_id = t.owner_id)
            order by m.created_at)
          from public.dates_event_prep_members m
          left join public.user_profiles p
            on p.id = m.user_id
          where m.prep_id = t.id
            and m.status in ('invited', 'accepted')),
          '[]'::jsonb) end,
        'tasks', case when mine.status <> 'accepted'
          then '[]'::jsonb else coalesce((
          select jsonb_agg(jsonb_build_object(
              'id', k.id, 'title', k.title,
              'status', k.status, 'dueDate', k.due_date,
              'isMine', k.created_by = v_me,
              'isAssignee', k.assignee_id = v_me,
              'assigneeUsername', p.username)
            order by k.due_date nulls last, k.created_at)
          from public.dates_event_prep_tasks k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.prep_id = t.id), '[]'::jsonb) end,
        'comments', case when mine.status <> 'accepted'
          then '[]'::jsonb else coalesce((
          select jsonb_agg(jsonb_build_object(
              'id', c.id, 'username', p.username,
              'isMe', c.author_id = v_me, 'body', c.body,
              'createdAt', c.created_at)
            order by c.created_at)
          from public.dates_event_prep_comments c
          left join public.user_profiles p
            on p.id = c.author_id
          where c.prep_id = t.id), '[]'::jsonb) end)
        order by t.event_date, t.created_at)
      from public.dates_event_preps t
      join public.dates_event_prep_members mine
        on mine.prep_id = t.id and mine.user_id = v_me
        and mine.status in ('invited', 'accepted')
      left join public.user_profiles op
        on op.id = t.owner_id
      where not (mine.status = 'invited'
        and public.dates_event_prep_blocked(
          v_me, t.owner_id))), '[]'::jsonb));
end;
$$;
revoke all on function public.my_dates_event_preps(boolean)
  from public, anon;
grant execute on function public.my_dates_event_preps(boolean)
  to authenticated;

create or replace function public.create_dates_event_prep(
  p_title text default null, p_date date default null,
  p_source_kind text default 'manual',
  p_source_ref uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_date date := p_date;
  v_kind text := coalesce(nullif(trim(coalesce(
    p_source_kind, '')), ''), 'manual');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_event_prep_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_kind = 'official' then
    select a.title, a.starts_on into v_title, v_date
      from public.academic_dates a where a.id = p_source_ref;
  elsif v_kind = 'personal' then
    select d.title, d.starts_on into v_title, v_date
      from public.dates_personal_planner d
     where d.id = p_source_ref and d.user_id = v_me;
  elsif v_kind <> 'manual' then
    return jsonb_build_object('ok', false);
  end if;
  if char_length(coalesce(v_title, '')) not between 1 and 90
     or v_date is null
     or v_date < (now() at time zone 'Asia/Kolkata')::date then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.dates_event_preps
    (owner_id, title, event_date, source_kind, source_ref)
  values (v_me, v_title, v_date, v_kind,
    case when v_kind = 'manual' then null
      else p_source_ref end)
  returning id into v_id;
  insert into public.dates_event_prep_members
    (prep_id, user_id, status, invited_by)
  values (v_id, v_me, 'accepted', v_me);
  perform public.bump_lifetime_stat(
    'dates_event_preps_created');
  perform public.bump_daily_stat('dates_event_preps_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_dates_event_prep(
  text, date, text, uuid) from public, anon;
grant execute on function public.create_dates_event_prep(
  text, date, text, uuid) to authenticated;

create or replace function public.edit_dates_event_prep(
  p_prep uuid, p_title text, p_date date)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_event_prep_enabled()
     or char_length(trim(coalesce(p_title, '')))
          not between 1 and 90
     or p_date is null
     or p_date < (now() at time zone 'Asia/Kolkata')::date then
    return jsonb_build_object('ok', false);
  end if;
  update public.dates_event_preps
    set title = trim(p_title), event_date = p_date,
        updated_at = now()
    where id = p_prep and owner_id = v_me
      and status = 'open';
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.edit_dates_event_prep(uuid, text, date)
  from public, anon;
grant execute on function
  public.edit_dates_event_prep(uuid, text, date)
  to authenticated;

-- Any accepted member invites by @username; blocked
-- with the inviter or the owner is excluded.
create or replace function
  public.invite_dates_event_prep_member(
    p_prep uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_prep public.dates_event_preps%rowtype;
  v_user uuid;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_prep from public.dates_event_preps
    where id = p_prep for update;
  select p.id into v_user from public.user_profiles p
    where lower(p.username) =
            lower(trim(coalesce(p_username, '')))
      and p.is_active = true and p.is_discoverable = true;
  select status into v_status
    from public.dates_event_prep_members
    where prep_id = p_prep and user_id = v_user;
  if v_prep.id is null or v_prep.status <> 'open'
     or not public.dates_event_prep_enabled()
     or not public.is_dates_event_prep_member(
          p_prep, v_me, true)
     or v_user is null or v_user = v_me
     or v_status in ('invited', 'accepted')
     or (select count(*)
         from public.dates_event_prep_members m
         where m.prep_id = p_prep
           and m.status in ('invited', 'accepted')) >= 30
     or public.dates_event_prep_blocked(v_me, v_user)
     or public.dates_event_prep_blocked(
          v_prep.owner_id, v_user) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.dates_event_prep_members
    (prep_id, user_id, status, invited_by)
  values (p_prep, v_user, 'invited', v_me)
  on conflict (prep_id, user_id) do update
    set status = 'invited',
        invited_by = excluded.invited_by,
        updated_at = now();
  perform public.bump_lifetime_stat(
    'dates_event_prep_invites');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.invite_dates_event_prep_member(uuid, text)
  from public, anon;
grant execute on function
  public.invite_dates_event_prep_member(uuid, text)
  to authenticated;

-- Invitee accepts/declines; decline works while off.
create or replace function public.respond_dates_event_prep(
  p_prep uuid, p_accept boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_prep public.dates_event_preps%rowtype;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_prep from public.dates_event_preps
    where id = p_prep for update;
  select status into v_status
    from public.dates_event_prep_members
    where prep_id = p_prep and user_id = v_me for update;
  if v_prep.id is null
     or v_status is distinct from 'invited' then
    return jsonb_build_object('ok', false);
  end if;
  if coalesce(p_accept, false) then
    if v_prep.status <> 'open'
       or not public.dates_event_prep_enabled()
       or public.dates_event_prep_blocked(
            v_me, v_prep.owner_id) then
      return jsonb_build_object('ok', false);
    end if;
    update public.dates_event_prep_members
      set status = 'accepted', updated_at = now()
      where prep_id = p_prep and user_id = v_me;
    perform public.bump_lifetime_stat(
      'dates_event_prep_joins');
  else
    update public.dates_event_prep_members
      set status = 'declined', updated_at = now()
      where prep_id = p_prep and user_id = v_me;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_dates_event_prep(uuid, boolean)
  from public, anon;
grant execute on function
  public.respond_dates_event_prep(uuid, boolean)
  to authenticated;

-- Members leave (works while off); owner closes instead.
create or replace function public.leave_dates_event_prep(
  p_prep uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  update public.dates_event_prep_members m
    set status = 'left', updated_at = now()
    from public.dates_event_preps t
    where m.prep_id = p_prep and m.user_id = v_me
      and m.status = 'accepted'
      and t.id = m.prep_id and t.owner_id <> v_me;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  update public.dates_event_prep_tasks
    set assignee_id = null, updated_at = now()
    where prep_id = p_prep and assignee_id = v_me;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.leave_dates_event_prep(uuid)
  from public, anon;
grant execute on function public.leave_dates_event_prep(uuid)
  to authenticated;

-- Owner removes a member (works while off).
create or replace function
  public.remove_dates_event_prep_member(
    p_prep uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_user uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_user from public.user_profiles p
    where lower(p.username) =
      lower(trim(coalesce(p_username, '')));
  if v_user is null or v_user = v_me
     or not exists (select 1 from public.dates_event_preps
          where id = p_prep and owner_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  update public.dates_event_prep_members
    set status = 'removed', updated_at = now()
    where prep_id = p_prep and user_id = v_user
      and status in ('invited', 'accepted');
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  update public.dates_event_prep_tasks
    set assignee_id = null, updated_at = now()
    where prep_id = p_prep and assignee_id = v_user;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.remove_dates_event_prep_member(uuid, text)
  from public, anon;
grant execute on function
  public.remove_dates_event_prep_member(uuid, text)
  to authenticated;

create or replace function
  public.set_dates_event_prep_status(
    p_prep uuid, p_completed boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_event_prep_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  update public.dates_event_preps
    set status = case when coalesce(p_completed, false)
          then 'completed' else 'open' end,
        updated_at = now()
    where id = p_prep and owner_id = v_me
      and status <> case when coalesce(p_completed, false)
          then 'completed' else 'open' end;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.set_dates_event_prep_status(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_dates_event_prep_status(uuid, boolean)
  to authenticated;

create or replace function
  public.dates_event_prep_assignee(
    p_prep uuid, p_username text)
returns uuid language sql stable security definer
set search_path = '' as $$
  select p.id from public.user_profiles p
  join public.dates_event_prep_members m
    on m.user_id = p.id and m.prep_id = p_prep
    and m.status = 'accepted'
  where lower(p.username) =
    lower(trim(coalesce(p_username, '')));
$$;
revoke all on function
  public.dates_event_prep_assignee(uuid, text)
  from public, anon, authenticated;

create or replace function public.add_dates_event_prep_task(
  p_prep uuid, p_title text,
  p_assignee text default null, p_due date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_assignee uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if trim(coalesce(p_assignee, '')) <> '' then
    v_assignee := public.dates_event_prep_assignee(
      p_prep, p_assignee);
    if v_assignee is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  if not public.dates_event_prep_enabled()
     or char_length(trim(coalesce(p_title, '')))
          not between 1 and 160
     or not public.is_dates_event_prep_member(
          p_prep, v_me, true)
     or not exists (select 1 from public.dates_event_preps
          where id = p_prep and status = 'open') then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.dates_event_prep_tasks
    (prep_id, created_by, assignee_id, title, due_date)
  values (p_prep, v_me, v_assignee, trim(p_title), p_due)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'dates_event_prep_tasks_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_dates_event_prep_task(
  uuid, text, text, date) from public, anon;
grant execute on function public.add_dates_event_prep_task(
  uuid, text, text, date) to authenticated;

-- Creator, assignee or owner updates a task.
create or replace function
  public.update_dates_event_prep_task(
    p_task uuid, p_title text,
    p_assignee text default null, p_due date default null,
    p_status text default 'planned')
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_task public.dates_event_prep_tasks%rowtype;
  v_assignee uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_task from public.dates_event_prep_tasks
    where id = p_task for update;
  if trim(coalesce(p_assignee, '')) <> '' then
    v_assignee := public.dates_event_prep_assignee(
      v_task.prep_id, p_assignee);
    if v_assignee is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  if v_task.id is null
     or not public.dates_event_prep_enabled()
     or char_length(trim(coalesce(p_title, '')))
          not between 1 and 160
     or coalesce(p_status, '') not in
          ('planned', 'doing', 'done')
     or not public.is_dates_event_prep_member(
          v_task.prep_id, v_me, true)
     or not exists (select 1
          from public.dates_event_preps t
          where t.id = v_task.prep_id
            and t.status = 'open'
            and (v_task.created_by = v_me
              or v_task.assignee_id = v_me
              or t.owner_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  update public.dates_event_prep_tasks
    set title = trim(p_title), assignee_id = v_assignee,
        due_date = p_due, status = p_status,
        updated_at = now()
    where id = p_task;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.update_dates_event_prep_task(
  uuid, text, text, date, text) from public, anon;
grant execute on function public.update_dates_event_prep_task(
  uuid, text, text, date, text) to authenticated;

-- Creator or owner deletes (works while off).
create or replace function
  public.delete_dates_event_prep_task(p_task uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.dates_event_prep_tasks k
    using public.dates_event_preps t
    where k.id = p_task and t.id = k.prep_id
      and (k.created_by = v_me or t.owner_id = v_me);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_dates_event_prep_task(uuid)
  from public, anon;
grant execute on function
  public.delete_dates_event_prep_task(uuid)
  to authenticated;

create or replace function
  public.add_dates_event_prep_comment(
    p_prep uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_event_prep_enabled()
     or char_length(trim(coalesce(p_body, '')))
          not between 1 and 500
     or not public.is_dates_event_prep_member(
          p_prep, v_me, true)
     or not exists (select 1 from public.dates_event_preps
          where id = p_prep and status = 'open') then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.dates_event_prep_comments
    (prep_id, author_id, body)
  values (p_prep, v_me, trim(p_body))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'dates_event_prep_comments_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_dates_event_prep_comment(uuid, text)
  from public, anon;
grant execute on function
  public.add_dates_event_prep_comment(uuid, text)
  to authenticated;

-- Author or owner deletes (works while off).
create or replace function
  public.delete_dates_event_prep_comment(p_comment uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.dates_event_prep_comments c
    using public.dates_event_preps t
    where c.id = p_comment and t.id = c.prep_id
      and (c.author_id = v_me or t.owner_id = v_me);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_dates_event_prep_comment(uuid)
  from public, anon;
grant execute on function
  public.delete_dates_event_prep_comment(uuid)
  to authenticated;

create or replace function
  public.admin_dates_event_prep_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'eventPrepViews', public.lifetime_stat(
      'dates_event_prep_views'),
    'eventPrepViewsToday', public.daily_stat(
      'dates_event_prep_views'),
    'eventPrepsCreated', public.lifetime_stat(
      'dates_event_preps_created'),
    'eventPrepsCreatedToday', public.daily_stat(
      'dates_event_preps_created'),
    'eventPrepsOpenNow', (select count(*)
      from public.dates_event_preps where status = 'open'),
    'eventPrepsCompletedNow', (select count(*)
      from public.dates_event_preps
      where status = 'completed'),
    'eventPrepMembersNow', (select count(*)
      from public.dates_event_prep_members
      where status = 'accepted'),
    'eventPrepInvites', public.lifetime_stat(
      'dates_event_prep_invites'),
    'eventPrepJoins', public.lifetime_stat(
      'dates_event_prep_joins'),
    'eventPrepTasksNow', (select count(*)
      from public.dates_event_prep_tasks),
    'eventPrepTasksDoneNow', (select count(*)
      from public.dates_event_prep_tasks
      where status = 'done'),
    'eventPrepTasksAdded', public.lifetime_stat(
      'dates_event_prep_tasks_added'),
    'eventPrepCommentsNow', (select count(*)
      from public.dates_event_prep_comments),
    'eventPrepCommentsAdded', public.lifetime_stat(
      'dates_event_prep_comments_added'),
    'eventPrepLinkedNow', (select count(*)
      from public.dates_event_preps
      where source_kind <> 'manual'));
end;
$$;
revoke all on function public.admin_dates_event_prep_stats()
  from public, anon;
grant execute on function public.admin_dates_event_prep_stats()
  to authenticated;

-- Saved searches cleanup (v600 SMALL): own only,
-- same scope + normalised query, keep first by order.
create or replace function
  public.saved_search_cleanup_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.saved_search_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'search_saved_cleanup_enabled'
        and value = 'false');
$$;
revoke all on function public.saved_search_cleanup_enabled()
  from public, anon, authenticated;

create or replace function public.dedupe_saved_searches()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_removed integer := 0;
  v_kept integer := 0;
begin
  if v_uid is null
     or not public.saved_search_cleanup_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  with ranked as (
    select id, row_number() over (
      partition by scope,
        lower(regexp_replace(trim(query), '\s+', ' ', 'g'))
      order by sort_order, created_at, id) as rn
    from public.saved_searches where user_id = v_uid)
  delete from public.saved_searches s
    using ranked
    where s.id = ranked.id and ranked.rn > 1;
  get diagnostics v_removed = row_count;
  with ranked as (
    select id, row_number() over (
      order by sort_order, created_at, id) - 1 as pos
    from public.saved_searches where user_id = v_uid)
  update public.saved_searches s
    set sort_order = ranked.pos, updated_at = now()
    from ranked where ranked.id = s.id;
  select count(*) into v_kept
    from public.saved_searches where user_id = v_uid;
  perform public.bump_lifetime_stat(
    'saved_search_cleanup_uses');
  perform public.bump_daily_stat(
    'saved_search_cleanup_uses');
  if v_removed > 0 then
    perform public.bump_lifetime_stat(
      'saved_search_cleanup_removed', v_removed);
    perform public.bump_daily_stat(
      'saved_search_cleanup_removed', now(), v_removed);
  end if;
  return jsonb_build_object('ok', true,
    'removed', v_removed, 'kept', v_kept);
end;
$$;
revoke all on function public.dedupe_saved_searches()
  from public, anon;
grant execute on function public.dedupe_saved_searches()
  to authenticated;

create or replace function
  public.admin_saved_search_cleanup_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'savedSearchCleanupUses', public.lifetime_stat(
      'saved_search_cleanup_uses'),
    'savedSearchCleanupUsesToday', public.daily_stat(
      'saved_search_cleanup_uses'),
    'savedSearchCleanupRemoved', public.lifetime_stat(
      'saved_search_cleanup_removed'),
    'savedSearchCleanupRemovedToday', public.daily_stat(
      'saved_search_cleanup_removed'));
end;
$$;
revoke all on function
  public.admin_saved_search_cleanup_stats()
  from public, anon;
grant execute on function
  public.admin_saved_search_cleanup_stats()
  to authenticated;
