-- Academics group revision club (v556 BIG) + Split copy
-- savings club (v556 SMALL). A persistent revision club by
-- subject: create (name, subject, weekly goal minutes),
-- join by code, members by @username log revision sessions
-- (minutes + topic) towards the weekly goal together, and
-- a board for notes and questions (questions can be marked
-- answered). Member-only reads (RLS), RPC-only writes, no
-- public counts; Admin sees counts only. Copying a savings
-- club is clipboard-only; the server records counts from
-- the real club after a membership check, never the text
-- or amounts. Lifetime counters only ever grow.
-- Labels/limits mirror ACADEMICS.revisionClub and
-- SPLIT.savingsClub.copy.

insert into public.site_settings (key, value) values
  ('revision_club_enabled', 'true'),
  ('split_savings_club_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('revision_club_views', 0),
  ('revision_clubs_created', 0),
  ('revision_club_joins', 0),
  ('revision_club_sessions', 0),
  ('revision_club_posts', 0),
  ('split_savings_club_copies', 0),
  ('split_savings_club_copy_members', 0),
  ('split_savings_club_copy_contributions', 0),
  ('split_savings_club_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.revision_clubs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  subject text not null
    check (char_length(subject) between 1 and 80),
  weekly_goal_minutes integer not null
    check (weekly_goal_minutes between 1 and 10080),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.revision_club_members (
  club_id uuid not null
    references public.revision_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index if not exists revision_club_members_user_idx
  on public.revision_club_members (user_id, club_id);
create table if not exists public.revision_club_sessions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.revision_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  minutes integer not null check (minutes between 1 and 1440),
  topic text not null check (char_length(topic) between 1 and 120),
  created_at timestamptz not null default now()
);
create index if not exists revision_club_sessions_club_idx
  on public.revision_club_sessions (club_id, created_at);
create table if not exists public.revision_club_posts (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.revision_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  kind text not null check (kind in ('note', 'question')),
  body text not null check (char_length(body) between 1 and 500),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists revision_club_posts_club_idx
  on public.revision_club_posts (club_id, created_at);

create or replace function public.revision_club_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'revision_club_enabled' and value = 'false');
$$;
revoke all on function public.revision_club_enabled()
  from public, anon, authenticated;

create or replace function public.is_revision_club_member(
  p_club uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.revision_club_members
    where club_id = p_club and user_id = p_user);
$$;
revoke all on function
  public.is_revision_club_member(uuid, uuid)
  from public, anon, authenticated;

-- Monday 00:00 IST of the current week (same week as the
-- listening club, reused so every weekly goal agrees).
-- public.jam_club_week_start() already exists.

alter table public.revision_clubs enable row level security;
alter table public.revision_club_members
  enable row level security;
alter table public.revision_club_sessions
  enable row level security;
alter table public.revision_club_posts
  enable row level security;
revoke all on public.revision_clubs
  from public, anon, authenticated;
revoke all on public.revision_club_members
  from public, anon, authenticated;
revoke all on public.revision_club_sessions
  from public, anon, authenticated;
revoke all on public.revision_club_posts
  from public, anon, authenticated;
grant select on public.revision_clubs to authenticated;
grant select on public.revision_club_members to authenticated;
grant select on public.revision_club_sessions to authenticated;
grant select on public.revision_club_posts to authenticated;
drop policy if exists "Revision club members only"
  on public.revision_clubs;
create policy "Revision club members only"
  on public.revision_clubs for select to authenticated
  using (public.is_revision_club_member(id, (select auth.uid())));
drop policy if exists "Revision club members only"
  on public.revision_club_members;
create policy "Revision club members only"
  on public.revision_club_members for select to authenticated
  using (public.is_revision_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Revision club members only"
  on public.revision_club_sessions;
create policy "Revision club members only"
  on public.revision_club_sessions for select to authenticated
  using (public.is_revision_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Revision club members only"
  on public.revision_club_posts;
create policy "Revision club members only"
  on public.revision_club_posts for select to authenticated
  using (public.is_revision_club_member(
    club_id, (select auth.uid())));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'revision_clubs') then
    alter publication supabase_realtime
      add table public.revision_clubs;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'revision_club_members') then
    alter publication supabase_realtime
      add table public.revision_club_members;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'revision_club_sessions') then
    alter publication supabase_realtime
      add table public.revision_club_sessions;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'revision_club_posts') then
    alter publication supabase_realtime
      add table public.revision_club_posts;
  end if;
end $$;

create or replace function public.my_revision_clubs(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_enabled() then
    return jsonb_build_object('enabled', false,
      'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('revision_club_views');
    perform public.bump_daily_stat('revision_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name,
        'subject', t.subject,
        'goalMinutes', t.weekly_goal_minutes,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case when t.closed_at is not null
          then 'closed' else 'open' end,
        'weekMinutes', coalesce((
          select sum(s.minutes)
            from public.revision_club_sessions s
           where s.club_id = t.id
             and s.created_at >= public.jam_club_week_start()), 0),
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'weekMinutes', coalesce((
              select sum(s.minutes)
                from public.revision_club_sessions s
               where s.club_id = t.id
                 and s.user_id = m.user_id
                 and s.created_at
                   >= public.jam_club_week_start()), 0))
            order by m.joined_at)
          from public.revision_club_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.club_id = t.id), '[]'::jsonb),
        'sessions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'username', p.username,
            'isMe', s.user_id = v_me,
            'minutes', s.minutes, 'topic', s.topic,
            'createdAt', s.created_at)
            order by s.created_at)
          from public.revision_club_sessions s
          left join public.user_profiles p on p.id = s.user_id
          where s.club_id = t.id
            and s.created_at >= public.jam_club_week_start()),
          '[]'::jsonb),
        'posts', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'kind', n.kind,
            'body', n.body,
            'answered', n.answered_at is not null,
            'createdAt', n.created_at) order by n.created_at)
          from public.revision_club_posts n
          left join public.user_profiles p on p.id = n.user_id
          where n.club_id = t.id), '[]'::jsonb))
        order by t.created_at)
      from public.revision_clubs t
      where public.is_revision_club_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_revision_clubs(boolean)
  from public, anon;
grant execute on function public.my_revision_clubs(boolean)
  to authenticated;

create or replace function public.create_revision_club(
  p_name text, p_subject text, p_goal_minutes integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := trim(coalesce(p_name, ''));
  v_subject text := trim(coalesce(p_subject, ''));
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 60
     or char_length(v_subject) not between 1 and 80
     or coalesce(p_goal_minutes, 0) not between 1 and 10080 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.revision_clubs
        (code, created_by, name, subject, weekly_goal_minutes)
      values (v_code, v_me, v_name, v_subject, p_goal_minutes)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.revision_club_members (club_id, user_id)
  values (v_id, v_me);
  perform public.bump_lifetime_stat('revision_clubs_created');
  perform public.bump_daily_stat('revision_clubs_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_revision_club(
  text, text, integer) from public, anon;
grant execute on function public.create_revision_club(
  text, text, integer) to authenticated;

create or replace function public.join_revision_club(p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_club public.revision_clubs%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_club from public.revision_clubs t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.closed_at is null;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_revision_club_member(v_club.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.revision_club_members m
   where m.club_id = v_club.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.revision_club_members (club_id, user_id)
  values (v_club.id, v_me)
  on conflict (club_id, user_id) do nothing;
  perform public.bump_lifetime_stat('revision_club_joins');
  perform public.bump_daily_stat('revision_club_joins');
  return jsonb_build_object('ok', true, 'id', v_club.id);
end;
$$;
revoke all on function public.join_revision_club(text)
  from public, anon;
grant execute on function public.join_revision_club(text)
  to authenticated;

-- The creator sets the weekly goal.
create or replace function public.set_revision_club_goal(
  p_club uuid, p_goal_minutes integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_goal_minutes, 0) not between 1 and 10080 then
    return jsonb_build_object('ok', false);
  end if;
  update public.revision_clubs t
     set weekly_goal_minutes = p_goal_minutes
   where t.id = p_club and t.closed_at is null
     and t.created_by = v_me;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_revision_club_goal(
  uuid, integer) from public, anon;
grant execute on function public.set_revision_club_goal(
  uuid, integer) to authenticated;

-- Log your own revision session towards the weekly goal.
create or replace function public.log_revision_club_session(
  p_club uuid, p_minutes integer, p_topic text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_topic text := trim(coalesce(p_topic, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_minutes, 0) not between 1 and 1440
     or char_length(v_topic) not between 1 and 120
     or not public.is_revision_club_member(p_club, v_me)
     or exists (select 1 from public.revision_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.revision_club_sessions
    (club_id, user_id, minutes, topic)
  values (p_club, v_me, p_minutes, v_topic)
  returning id into v_id;
  perform public.bump_lifetime_stat('revision_club_sessions');
  perform public.bump_daily_stat('revision_club_sessions');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.log_revision_club_session(
  uuid, integer, text) from public, anon;
grant execute on function public.log_revision_club_session(
  uuid, integer, text) to authenticated;

-- Deleting your own session always works.
create or replace function public.delete_revision_club_session(
  p_session uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.revision_club_sessions s
   where s.id = p_session and s.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_revision_club_session(uuid)
  from public, anon;
grant execute on function public.delete_revision_club_session(uuid)
  to authenticated;

create or replace function public.add_revision_club_post(
  p_club uuid, p_kind text, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_kind, '') not in ('note', 'question')
     or char_length(v_body) not between 1 and 500
     or not public.is_revision_club_member(p_club, v_me)
     or exists (select 1 from public.revision_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.revision_club_posts
    (club_id, user_id, kind, body)
  values (p_club, v_me, p_kind, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('revision_club_posts');
  perform public.bump_daily_stat('revision_club_posts');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_revision_club_post(
  uuid, text, text) from public, anon;
grant execute on function public.add_revision_club_post(
  uuid, text, text) to authenticated;

-- The author or the club creator marks a question answered
-- (or reopens it). Always works for your own question.
create or replace function
  public.set_revision_club_post_answered(
    p_post uuid, p_answered boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  update public.revision_club_posts n
     set answered_at = case when coalesce(p_answered, true)
       then now() else null end
    from public.revision_clubs t
   where n.id = p_post and n.kind = 'question'
     and t.id = n.club_id
     and (n.user_id = v_me or t.created_by = v_me);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_revision_club_post_answered(
  uuid, boolean) from public, anon;
grant execute on function public.set_revision_club_post_answered(
  uuid, boolean) to authenticated;

-- Deleting your own board post always works.
create or replace function public.delete_revision_club_post(
  p_post uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.revision_club_posts n
   where n.id = p_post and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_revision_club_post(uuid)
  from public, anon;
grant execute on function public.delete_revision_club_post(uuid)
  to authenticated;

-- Leaving always works; the creator closes instead so the
-- club stays on everyone's list as closed.
create or replace function public.leave_revision_club(
  p_club uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.revision_clubs t where t.id = p_club;
  if v_creator is null
     or not public.is_revision_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.revision_clubs t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_club;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.revision_club_members m
   where m.club_id = p_club and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_revision_club(uuid)
  from public, anon;
grant execute on function public.leave_revision_club(uuid)
  to authenticated;

create or replace function public.admin_revision_club_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'revisionClubViews',
      public.lifetime_stat('revision_club_views'),
    'revisionClubViewsToday',
      public.daily_stat('revision_club_views'),
    'revisionClubsCreated',
      public.lifetime_stat('revision_clubs_created'),
    'revisionClubsCreatedToday',
      public.daily_stat('revision_clubs_created'),
    'revisionClubsOpenNow', (select count(*)
      from public.revision_clubs where closed_at is null),
    'revisionClubMembersNow', (select count(*)
      from public.revision_club_members),
    'revisionClubJoins',
      public.lifetime_stat('revision_club_joins'),
    'revisionClubJoinsToday',
      public.daily_stat('revision_club_joins'),
    'revisionClubSessionsNow', (select count(*)
      from public.revision_club_sessions),
    'revisionClubSessionsAdded',
      public.lifetime_stat('revision_club_sessions'),
    'revisionClubSessionsToday',
      public.daily_stat('revision_club_sessions'),
    'revisionClubPostsNow', (select count(*)
      from public.revision_club_posts),
    'revisionClubPostsAdded',
      public.lifetime_stat('revision_club_posts'),
    'revisionClubQuestionsNow', (select count(*)
      from public.revision_club_posts where kind = 'question'),
    'revisionClubsGoalMetNow', (select count(*)
      from public.revision_clubs t
      where t.closed_at is null and coalesce((
        select sum(s.minutes)
          from public.revision_club_sessions s
         where s.club_id = t.id
           and s.created_at >= public.jam_club_week_start()), 0)
        >= t.weekly_goal_minutes));
end;
$$;
revoke all on function public.admin_revision_club_stats()
  from public, anon;
grant execute on function public.admin_revision_club_stats()
  to authenticated;

-- Copy savings club: member-checked, count-only,
-- members/contributions/notes counted from the real club.
-- Needs the savings club on.
create or replace function
  public.split_savings_club_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_savings_club_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'split_savings_club_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.split_savings_club_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_split_savings_club_copy(p_club uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_contributions integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_copy_enabled()
     or not public.is_split_savings_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.split_savings_club_members m
   where m.club_id = p_club;
  select count(*) into v_contributions
    from public.split_savings_club_contributions c
   where c.club_id = p_club;
  select count(*) into v_notes
    from public.split_savings_club_notes n
   where n.club_id = p_club;
  perform public.bump_lifetime_stat('split_savings_club_copies');
  perform public.bump_daily_stat('split_savings_club_copies');
  perform public.bump_lifetime_stat(
    'split_savings_club_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'split_savings_club_copy_contributions', v_contributions);
  perform public.bump_lifetime_stat(
    'split_savings_club_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members,
    'contributions', v_contributions, 'notes', v_notes);
end;
$$;
revoke all on function public.record_split_savings_club_copy(uuid)
  from public, anon;
grant execute on function public.record_split_savings_club_copy(uuid)
  to authenticated;

create or replace function
  public.admin_split_savings_club_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'savingsClubCopies',
      public.lifetime_stat('split_savings_club_copies'),
    'savingsClubCopiesToday',
      public.daily_stat('split_savings_club_copies'),
    'savingsClubCopyMembers', public.lifetime_stat(
      'split_savings_club_copy_members'),
    'savingsClubCopyContributions', public.lifetime_stat(
      'split_savings_club_copy_contributions'),
    'savingsClubCopyNotes', public.lifetime_stat(
      'split_savings_club_copy_notes'));
end;
$$;
revoke all on function
  public.admin_split_savings_club_copy_stats()
  from public, anon;
grant execute on function
  public.admin_split_savings_club_copy_stats()
  to authenticated;

-- Same savings club read as v555, plus whether copying is
-- on so the button stays honest if Admin toggles mid-session.
create or replace function public.my_split_savings_clubs(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'split_savings_club_views');
    perform public.bump_daily_stat('split_savings_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.split_savings_club_copy_enabled(),
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name,
        'goalAmount', t.goal_amount,
        'targetDate', t.target_date,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case when t.closed_at is not null
          then 'closed' else 'open' end,
        'savedTotal', coalesce((
          select sum(c.amount)
            from public.split_savings_club_contributions c
           where c.club_id = t.id), 0),
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'contributed', coalesce((
              select sum(c.amount)
                from public.split_savings_club_contributions c
               where c.club_id = t.id
                 and c.user_id = m.user_id), 0))
            order by m.joined_at)
          from public.split_savings_club_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.club_id = t.id), '[]'::jsonb),
        'contributions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', c.id, 'username', p.username,
            'isMe', c.user_id = v_me,
            'amount', c.amount,
            'createdAt', c.created_at)
            order by c.created_at)
          from public.split_savings_club_contributions c
          left join public.user_profiles p on p.id = c.user_id
          where c.club_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.split_savings_club_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.club_id = t.id), '[]'::jsonb))
        order by t.created_at)
      from public.split_savings_clubs t
      where public.is_split_savings_club_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_savings_clubs(boolean)
  from public, anon;
grant execute on function public.my_split_savings_clubs(boolean)
  to authenticated;

notify pgrst, 'reload schema';
