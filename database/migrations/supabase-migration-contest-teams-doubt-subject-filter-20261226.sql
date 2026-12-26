-- Coding contest team formation (v586 BIG) + Academics
-- doubt session subject filter (v586 SMALL). Contest
-- teams: signed-in Coding panel; create a team for an
-- upcoming contest (central platform list, contest name,
-- optional validated http/https link, date/time), invite
-- members by @username with a central role, invitees
-- accept/decline, owner edits/closes/removes members and
-- sets roles, members leave, accepted members share
-- plain team board notes. Team size cap 6 (invited +
-- accepted). Details member/invitee-only, notes
-- accepted-member-only, blocked excluded, @username
-- labels, no public aggregate counts/ratings/reminders.
-- Filter: plain All plus subjects present in helpers/
-- sessions, composing with lists + search; only a count
-- of uses is recorded. Lifetime counters only grow.
-- Bounds mirror CODING.contestTeams and
-- ACADEMICS.doubtSessions.subjectFilter.

insert into public.site_settings (key, value) values
  ('coding_contest_teams_enabled', 'true'),
  ('academics_doubt_sessions_subject_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_contest_teams_created', 0),
  ('coding_contest_team_invites', 0),
  ('coding_contest_team_accepted', 0),
  ('coding_contest_team_declined', 0),
  ('coding_contest_team_left', 0),
  ('coding_contest_team_removed', 0),
  ('coding_contest_teams_closed', 0),
  ('coding_contest_team_notes', 0),
  ('coding_contest_team_views', 0),
  ('academics_doubt_session_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_contest_teams (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null
    references public.user_profiles (id) on delete cascade,
  platform text not null check (platform in (
    'codeforces', 'leetcode', 'codechef', 'atcoder',
    'hackerearth', 'hackerrank', 'other')),
  contest text not null
    check (char_length(btrim(contest)) between 1 and 120),
  link text not null default ''
    check (char_length(link) <= 500
      and (link = '' or link ~* '^https?://[^[:space:]]+$')),
  starts_at timestamptz not null,
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists coding_contest_teams_owner_idx
  on public.coding_contest_teams (owner_id, created_at desc);

create table if not exists
  public.coding_contest_team_members (
  team_id uuid not null
    references public.coding_contest_teams (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  role text not null default 'solver' check (role in (
    'lead', 'solver', 'implementer', 'debugger',
    'reviewer')),
  status text not null default 'invited' check (status in (
    'invited', 'accepted', 'declined', 'left', 'removed')),
  invited_by uuid
    references public.user_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index if not exists coding_contest_team_members_user_idx
  on public.coding_contest_team_members
    (user_id, status, created_at desc);

create table if not exists public.coding_contest_team_notes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null
    references public.coding_contest_teams (id)
    on delete cascade,
  author_id uuid not null
    references public.user_profiles (id) on delete cascade,
  body text not null
    check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists coding_contest_team_notes_team_idx
  on public.coding_contest_team_notes (team_id, created_at);

alter table public.coding_contest_teams
  enable row level security;
revoke all on public.coding_contest_teams
  from public, anon, authenticated;
grant select on public.coding_contest_teams
  to authenticated;
alter table public.coding_contest_team_members
  enable row level security;
revoke all on public.coding_contest_team_members
  from public, anon, authenticated;
grant select on public.coding_contest_team_members
  to authenticated;
alter table public.coding_contest_team_notes
  enable row level security;
revoke all on public.coding_contest_team_notes
  from public, anon, authenticated;
grant select on public.coding_contest_team_notes
  to authenticated;

-- Security-definer helpers keep RLS non-recursive.
create or replace function
  public.coding_contest_team_visible(p_team uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.coding_contest_team_members m
    where m.team_id = p_team
      and m.user_id = (select auth.uid())
      and m.status in ('invited', 'accepted'));
$$;
revoke all on function
  public.coding_contest_team_visible(uuid)
  from public, anon, authenticated;
grant execute on function
  public.coding_contest_team_visible(uuid)
  to authenticated;

create or replace function
  public.coding_contest_team_member(p_team uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.coding_contest_team_members m
    where m.team_id = p_team
      and m.user_id = (select auth.uid())
      and m.status = 'accepted');
$$;
revoke all on function
  public.coding_contest_team_member(uuid)
  from public, anon, authenticated;
grant execute on function
  public.coding_contest_team_member(uuid)
  to authenticated;

drop policy if exists "Contest teams member invitee"
  on public.coding_contest_teams;
create policy "Contest teams member invitee"
  on public.coding_contest_teams
  for select to authenticated
  using (public.coding_contest_team_visible(id));
drop policy if exists "Contest team members visible"
  on public.coding_contest_team_members;
create policy "Contest team members visible"
  on public.coding_contest_team_members
  for select to authenticated
  using (public.coding_contest_team_visible(team_id));
drop policy if exists "Contest team notes members"
  on public.coding_contest_team_notes;
create policy "Contest team notes members"
  on public.coding_contest_team_notes
  for select to authenticated
  using (public.coding_contest_team_member(team_id));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'coding_contest_teams') then
    alter publication supabase_realtime
      add table public.coding_contest_teams;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_contest_team_members') then
    alter publication supabase_realtime
      add table public.coding_contest_team_members;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_contest_team_notes') then
    alter publication supabase_realtime
      add table public.coding_contest_team_notes;
  end if;
end $$;

create or replace function
  public.coding_contest_teams_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_contest_teams_enabled'
      and value = 'false');
$$;
revoke all on function public.coding_contest_teams_enabled()
  from public, anon, authenticated;

create or replace function
  public.academics_doubt_session_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_doubt_sessions_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_doubt_sessions_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_doubt_session_subject_filter_enabled()
  from public, anon, authenticated;

-- Panel read: only teams I own, am in, or am invited to.
-- Invites from people blocked either way are excluded.
-- Board notes only for accepted members.
create or replace function
  public.my_coding_contest_teams(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.coding_contest_teams_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'coding_contest_team_views');
    perform public.bump_daily_stat(
      'coding_contest_team_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id, 'platform', t.platform,
          'contest', t.contest, 'link', t.link,
          'startsAt', t.starts_at, 'status', t.status,
          'ownerUsername', coalesce(op.username, ''),
          'mine', t.owner_id = v_me,
          'myStatus', mine.status,
          'myRole', mine.role,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', coalesce(mp.username, ''),
                'role', m.role, 'status', m.status,
                'isOwner', m.user_id = t.owner_id)
              order by (m.user_id = t.owner_id) desc,
                m.created_at, m.user_id)
            from public.coding_contest_team_members m
            join public.user_profiles mp on mp.id = m.user_id
            where m.team_id = t.id
              and m.status in ('invited', 'accepted')),
            '[]'::jsonb),
          'notes', case when mine.status <> 'accepted'
            then '[]'::jsonb
            else coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', coalesce(np.username, ''),
                  'body', n.body, 'createdAt', n.created_at)
                order by n.created_at, n.id)
              from public.coding_contest_team_notes n
              join public.user_profiles np
                on np.id = n.author_id
              where n.team_id = t.id), '[]'::jsonb) end,
          'createdAt', t.created_at)
        order by t.starts_at, t.created_at desc, t.id)
      from public.coding_contest_teams t
      join public.coding_contest_team_members mine
        on mine.team_id = t.id and mine.user_id = v_me
        and mine.status in ('invited', 'accepted')
      join public.user_profiles op on op.id = t.owner_id
      where not (mine.status = 'invited' and exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_me
               and b.blocked_id = t.owner_id)
           or (b.blocker_id = t.owner_id
               and b.blocked_id = v_me)))),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_contest_teams(boolean)
  from public, anon;
grant execute on function
  public.my_coding_contest_teams(boolean)
  to authenticated;

create or replace function
  public.create_coding_contest_team(
    p_platform text, p_contest text, p_link text,
    p_starts_at timestamptz)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_contest_teams_enabled()
     or coalesce(p_platform, '') not in (
       'codeforces', 'leetcode', 'codechef', 'atcoder',
       'hackerearth', 'hackerrank', 'other')
     or char_length(btrim(coalesce(p_contest, '')))
          not between 1 and 120
     or char_length(btrim(coalesce(p_link, ''))) > 500
     or (btrim(coalesce(p_link, '')) <> ''
         and btrim(p_link) !~* '^https?://[^[:space:]]+$')
     or p_starts_at is null
     or p_starts_at <= now()
     or p_starts_at > now() + interval '180 days'
     or (select count(*) from public.coding_contest_teams t
         where t.owner_id = v_me and t.status = 'open') >= 20
  then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_contest_teams (
    owner_id, platform, contest, link, starts_at)
  values (v_me, p_platform, btrim(p_contest),
    btrim(coalesce(p_link, '')), p_starts_at)
  returning id into v_id;
  insert into public.coding_contest_team_members (
    team_id, user_id, role, status, invited_by)
  values (v_id, v_me, 'lead', 'accepted', v_me);
  perform public.bump_lifetime_stat(
    'coding_contest_teams_created');
  perform public.bump_daily_stat(
    'coding_contest_teams_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_coding_contest_team(
  text, text, text, timestamptz) from public, anon;
grant execute on function public.create_coding_contest_team(
  text, text, text, timestamptz) to authenticated;

-- Owner invites by @username with a role. Capacity counts
-- invited + accepted against the central cap of 6.
-- Re-inviting someone who declined/left/was removed
-- reopens their row. Blocked either way is excluded.
create or replace function
  public.invite_coding_contest_team_member(
    p_team_id uuid, p_username text, p_role text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_team public.coding_contest_teams%rowtype;
  v_user uuid;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_team from public.coding_contest_teams
    where id = p_team_id for update;
  select p.id into v_user from public.user_profiles p
    where lower(p.username) =
            lower(btrim(coalesce(p_username, '')))
      and p.is_active = true and p.is_discoverable = true;
  select status into v_status
    from public.coding_contest_team_members
    where team_id = p_team_id and user_id = v_user;
  if v_team.id is null or v_team.owner_id <> v_me
     or v_team.status <> 'open'
     or not public.coding_contest_teams_enabled()
     or v_user is null or v_user = v_me
     or coalesce(p_role, '') not in (
       'lead', 'solver', 'implementer', 'debugger',
       'reviewer')
     or v_status in ('invited', 'accepted')
     or (select count(*)
         from public.coding_contest_team_members m
         where m.team_id = p_team_id
           and m.status in ('invited', 'accepted')) >= 6
     or exists (select 1 from public.user_blocks b
          where (b.blocker_id = v_me
                 and b.blocked_id = v_user)
             or (b.blocker_id = v_user
                 and b.blocked_id = v_me)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_contest_team_members (
    team_id, user_id, role, status, invited_by)
  values (p_team_id, v_user, p_role, 'invited', v_me)
  on conflict (team_id, user_id) do update
    set role = excluded.role, status = 'invited',
        invited_by = excluded.invited_by,
        updated_at = now();
  perform public.bump_lifetime_stat(
    'coding_contest_team_invites');
  perform public.bump_daily_stat(
    'coding_contest_team_invites');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.invite_coding_contest_team_member(uuid, text, text)
  from public, anon;
grant execute on function
  public.invite_coding_contest_team_member(uuid, text, text)
  to authenticated;

-- Invitee accepts (capacity rechecked) or declines;
-- accepted non-owner member leaves. Decline and leave
-- work while the feature is off.
create or replace function
  public.respond_coding_contest_team(
    p_team_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_team public.coding_contest_teams%rowtype;
  v_status text;
  v_stat text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_team from public.coding_contest_teams
    where id = p_team_id for update;
  select status into v_status
    from public.coding_contest_team_members
    where team_id = p_team_id and user_id = v_me
    for update;
  if v_team.id is null or v_status is null
     or v_team.status <> 'open'
     or coalesce(p_action, '') not in
          ('accept', 'decline', 'leave') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'accept' then
    if v_status <> 'invited'
       or not public.coding_contest_teams_enabled()
       or (select count(*)
           from public.coding_contest_team_members m
           where m.team_id = p_team_id
             and m.status = 'accepted') >= 6 then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_contest_team_members
      set status = 'accepted', updated_at = now()
      where team_id = p_team_id and user_id = v_me;
    v_stat := 'coding_contest_team_accepted';
  elsif p_action = 'decline' then
    if v_status <> 'invited' then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_contest_team_members
      set status = 'declined', updated_at = now()
      where team_id = p_team_id and user_id = v_me;
    v_stat := 'coding_contest_team_declined';
  else
    if v_status <> 'accepted' or v_team.owner_id = v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_contest_team_members
      set status = 'left', updated_at = now()
      where team_id = p_team_id and user_id = v_me;
    v_stat := 'coding_contest_team_left';
  end if;
  perform public.bump_lifetime_stat(v_stat);
  perform public.bump_daily_stat(v_stat);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.respond_coding_contest_team(uuid, text)
  from public, anon;
grant execute on function
  public.respond_coding_contest_team(uuid, text)
  to authenticated;

-- Owner management: edit, close, remove a member, set a
-- member role. Edit/set_role need the feature on; remove
-- and close work while off.
create or replace function
  public.manage_coding_contest_team(
    p_team_id uuid, p_action text,
    p_username text default null, p_role text default null,
    p_platform text default null, p_contest text default null,
    p_link text default null,
    p_starts_at timestamptz default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_team public.coding_contest_teams%rowtype;
  v_user uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_team from public.coding_contest_teams
    where id = p_team_id for update;
  if v_team.id is null or v_team.owner_id <> v_me
     or coalesce(p_action, '') not in
          ('edit', 'close', 'remove', 'set_role') then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'close' then
    if v_team.status <> 'open' then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_contest_teams
      set status = 'closed', updated_at = now()
      where id = p_team_id;
    perform public.bump_lifetime_stat(
      'coding_contest_teams_closed');
    perform public.bump_daily_stat(
      'coding_contest_teams_closed');
    return jsonb_build_object('ok', true);
  end if;
  if v_team.status <> 'open' then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'edit' then
    if not public.coding_contest_teams_enabled()
       or coalesce(p_platform, '') not in (
         'codeforces', 'leetcode', 'codechef', 'atcoder',
         'hackerearth', 'hackerrank', 'other')
       or char_length(btrim(coalesce(p_contest, '')))
            not between 1 and 120
       or char_length(btrim(coalesce(p_link, ''))) > 500
       or (btrim(coalesce(p_link, '')) <> ''
           and btrim(p_link) !~* '^https?://[^[:space:]]+$')
       or p_starts_at is null
       or p_starts_at <= now()
       or p_starts_at > now() + interval '180 days' then
      return jsonb_build_object('ok', false);
    end if;
    update public.coding_contest_teams
      set platform = p_platform, contest = btrim(p_contest),
          link = btrim(coalesce(p_link, '')),
          starts_at = p_starts_at, updated_at = now()
      where id = p_team_id;
    return jsonb_build_object('ok', true);
  end if;
  select p.id into v_user from public.user_profiles p
    where lower(p.username) =
            lower(btrim(coalesce(p_username, '')));
  if v_user is null or v_user = v_me then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'remove' then
    update public.coding_contest_team_members
      set status = 'removed', updated_at = now()
      where team_id = p_team_id and user_id = v_user
        and status in ('invited', 'accepted');
    if not found then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat(
      'coding_contest_team_removed');
    perform public.bump_daily_stat(
      'coding_contest_team_removed');
    return jsonb_build_object('ok', true);
  end if;
  -- set_role
  if not public.coding_contest_teams_enabled()
     or coalesce(p_role, '') not in (
       'lead', 'solver', 'implementer', 'debugger',
       'reviewer') then
    return jsonb_build_object('ok', false);
  end if;
  update public.coding_contest_team_members
    set role = p_role, updated_at = now()
    where team_id = p_team_id and user_id = v_user
      and status in ('invited', 'accepted');
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.manage_coding_contest_team(
  uuid, text, text, text, text, text, text, timestamptz)
  from public, anon;
grant execute on function public.manage_coding_contest_team(
  uuid, text, text, text, text, text, text, timestamptz)
  to authenticated;

-- Team board note: accepted members of an open team.
create or replace function
  public.add_coding_contest_team_note(
    p_team_id uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_contest_teams_enabled()
     or char_length(btrim(coalesce(p_body, '')))
          not between 1 and 500
     or not exists (select 1
          from public.coding_contest_teams t
          join public.coding_contest_team_members m
            on m.team_id = t.id and m.user_id = v_me
            and m.status = 'accepted'
          where t.id = p_team_id and t.status = 'open')
     or (select count(*)
         from public.coding_contest_team_notes n
         where n.team_id = p_team_id) >= 200 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_contest_team_notes (
    team_id, author_id, body)
  values (p_team_id, v_me, btrim(p_body));
  perform public.bump_lifetime_stat(
    'coding_contest_team_notes');
  perform public.bump_daily_stat(
    'coding_contest_team_notes');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.add_coding_contest_team_note(uuid, text)
  from public, anon;
grant execute on function
  public.add_coding_contest_team_note(uuid, text)
  to authenticated;

create or replace function
  public.admin_coding_contest_team_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'contestTeamsOpenNow', (select count(*)
      from public.coding_contest_teams
      where status = 'open'),
    'contestTeamsClosedNow', (select count(*)
      from public.coding_contest_teams
      where status = 'closed'),
    'contestTeamMembersNow', (select count(*)
      from public.coding_contest_team_members
      where status = 'accepted'),
    'contestTeamInvitesNow', (select count(*)
      from public.coding_contest_team_members
      where status = 'invited'),
    'contestTeamsCreated', public.lifetime_stat(
      'coding_contest_teams_created'),
    'contestTeamsCreatedToday', public.daily_stat(
      'coding_contest_teams_created'),
    'contestTeamInvites', public.lifetime_stat(
      'coding_contest_team_invites'),
    'contestTeamAccepted', public.lifetime_stat(
      'coding_contest_team_accepted'),
    'contestTeamDeclined', public.lifetime_stat(
      'coding_contest_team_declined'),
    'contestTeamLeft', public.lifetime_stat(
      'coding_contest_team_left'),
    'contestTeamRemoved', public.lifetime_stat(
      'coding_contest_team_removed'),
    'contestTeamsClosed', public.lifetime_stat(
      'coding_contest_teams_closed'),
    'contestTeamNotes', public.lifetime_stat(
      'coding_contest_team_notes'),
    'contestTeamViews', public.lifetime_stat(
      'coding_contest_team_views'),
    'contestTeamViewsToday', public.daily_stat(
      'coding_contest_team_views'));
end;
$$;
revoke all on function public.admin_coding_contest_team_stats()
  from public, anon;
grant execute on function
  public.admin_coding_contest_team_stats()
  to authenticated;

-- Doubt panel read gains subjectFilterEnabled (v586
-- SMALL); otherwise identical to v585.
create or replace function
  public.my_academics_doubt_sessions(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.academics_doubt_sessions_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'academics_doubt_sessions_board_views');
    perform public.bump_daily_stat(
      'academics_doubt_sessions_board_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'subjectFilterEnabled',
      public.academics_doubt_session_subject_filter_enabled(),
    'myHelper', (
      select jsonb_build_object(
          'subjects', h.subjects, 'topics', h.topics,
          'availability', h.availability, 'active', h.active)
      from public.academics_doubt_helpers h
      where h.user_id = v_me),
    'helpers', case when not v_enabled then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
            'username', coalesce(p.username, ''),
            'subjects', h.subjects, 'topics', h.topics,
            'availability', h.availability)
          order by h.updated_at desc, h.user_id)
        from public.academics_doubt_helpers h
        join public.user_profiles p on p.id = h.user_id
        where h.active and h.user_id <> v_me
          and p.is_active = true
          and p.is_discoverable = true
          and p.username is not null
          and not exists (select 1
            from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = h.user_id)
               or (b.blocker_id = h.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb) end,
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id, 'subject', s.subject, 'topic', s.topic,
          'question', s.question,
          'preferredAt', s.preferred_at,
          'scheduledAt', s.scheduled_at, 'status', s.status,
          'learnerUsername', coalesce(lp.username, ''),
          'helperUsername', coalesce(hp.username, ''),
          'mine', s.learner_id = v_me,
          'helping', s.helper_id = v_me,
          'myNote', coalesce((
            select n.note
            from public.academics_doubt_session_notes n
            where n.session_id = s.id and n.author_id = v_me),
            ''),
          'createdAt', s.created_at)
        order by s.created_at desc, s.id)
      from public.academics_doubt_sessions s
      join public.user_profiles lp on lp.id = s.learner_id
      join public.user_profiles hp on hp.id = s.helper_id
      where s.learner_id = v_me or s.helper_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_doubt_sessions(boolean)
  from public, anon;
grant execute on function
  public.my_academics_doubt_sessions(boolean)
  to authenticated;

-- Count one subject filter use; never the subject.
create or replace function
  public.record_academics_doubt_session_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public
        .academics_doubt_session_subject_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_doubt_session_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_doubt_session_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_doubt_session_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_doubt_session_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_doubt_session_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'doubtSessionSubjectFilterUses', public.lifetime_stat(
      'academics_doubt_session_subject_filter_uses'),
    'doubtSessionSubjectFilterUsesToday', public.daily_stat(
      'academics_doubt_session_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_doubt_session_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_doubt_session_subject_filter_stats()
  to authenticated;
