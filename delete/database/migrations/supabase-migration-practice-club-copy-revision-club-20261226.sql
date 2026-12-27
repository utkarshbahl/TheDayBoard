-- Coding group practice club (v557 BIG) + Academics copy
-- revision club (v557 SMALL). A persistent practice club
-- by topic: create (name, topic, weekly problems goal),
-- join by code, members by @username log solved problems
-- towards the weekly goal together, and a board for notes
-- and questions (questions can be marked answered).
-- Member-only reads (RLS), RPC-only writes, no public
-- counts; Admin sees counts only. Copying a revision club
-- is clipboard-only; the server records counts from the
-- real club after a membership check, never the text.
-- Lifetime counters only ever grow.
-- Labels/limits mirror CODING.practiceClub and
-- ACADEMICS.revisionClub.copy.

insert into public.site_settings (key, value) values
  ('coding_practice_club_enabled', 'true'),
  ('revision_club_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_practice_club_views', 0),
  ('coding_practice_clubs_created', 0),
  ('coding_practice_club_joins', 0),
  ('coding_practice_club_solved', 0),
  ('coding_practice_club_posts', 0),
  ('revision_club_copies', 0),
  ('revision_club_copy_members', 0),
  ('revision_club_copy_sessions', 0),
  ('revision_club_copy_posts', 0)
on conflict (stat_key) do nothing;

create table if not exists public.coding_practice_clubs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  topic text not null
    check (char_length(topic) between 1 and 80),
  weekly_goal_problems integer not null
    check (weekly_goal_problems between 1 and 1000),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.coding_practice_club_members (
  club_id uuid not null
    references public.coding_practice_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index if not exists coding_practice_club_members_user_idx
  on public.coding_practice_club_members (user_id, club_id);
create table if not exists public.coding_practice_club_solved (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.coding_practice_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  problems integer not null check (problems between 1 and 100),
  problem text not null check (char_length(problem) between 1 and 120),
  created_at timestamptz not null default now()
);
create index if not exists coding_practice_club_solved_club_idx
  on public.coding_practice_club_solved (club_id, created_at);
create table if not exists public.coding_practice_club_posts (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.coding_practice_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  kind text not null check (kind in ('note', 'question')),
  body text not null check (char_length(body) between 1 and 500),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists coding_practice_club_posts_club_idx
  on public.coding_practice_club_posts (club_id, created_at);

create or replace function public.coding_practice_club_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'coding_practice_club_enabled' and value = 'false');
$$;
revoke all on function public.coding_practice_club_enabled()
  from public, anon, authenticated;

create or replace function public.is_coding_practice_club_member(
  p_club uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.coding_practice_club_members
    where club_id = p_club and user_id = p_user);
$$;
revoke all on function
  public.is_coding_practice_club_member(uuid, uuid)
  from public, anon, authenticated;

-- Monday 00:00 IST of the current week (same week as the
-- listening club, reused so every weekly goal agrees).
-- public.jam_club_week_start() already exists.

alter table public.coding_practice_clubs enable row level security;
alter table public.coding_practice_club_members
  enable row level security;
alter table public.coding_practice_club_solved
  enable row level security;
alter table public.coding_practice_club_posts
  enable row level security;
revoke all on public.coding_practice_clubs
  from public, anon, authenticated;
revoke all on public.coding_practice_club_members
  from public, anon, authenticated;
revoke all on public.coding_practice_club_solved
  from public, anon, authenticated;
revoke all on public.coding_practice_club_posts
  from public, anon, authenticated;
grant select on public.coding_practice_clubs to authenticated;
grant select on public.coding_practice_club_members to authenticated;
grant select on public.coding_practice_club_solved to authenticated;
grant select on public.coding_practice_club_posts to authenticated;
drop policy if exists "Practice club members only"
  on public.coding_practice_clubs;
create policy "Practice club members only"
  on public.coding_practice_clubs for select to authenticated
  using (public.is_coding_practice_club_member(id, (select auth.uid())));
drop policy if exists "Practice club members only"
  on public.coding_practice_club_members;
create policy "Practice club members only"
  on public.coding_practice_club_members for select to authenticated
  using (public.is_coding_practice_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Practice club members only"
  on public.coding_practice_club_solved;
create policy "Practice club members only"
  on public.coding_practice_club_solved for select to authenticated
  using (public.is_coding_practice_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Practice club members only"
  on public.coding_practice_club_posts;
create policy "Practice club members only"
  on public.coding_practice_club_posts for select to authenticated
  using (public.is_coding_practice_club_member(
    club_id, (select auth.uid())));

do $$
begin
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'coding_practice_clubs') then
    alter publication supabase_realtime
      add table public.coding_practice_clubs;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'coding_practice_club_members') then
    alter publication supabase_realtime
      add table public.coding_practice_club_members;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'coding_practice_club_solved') then
    alter publication supabase_realtime
      add table public.coding_practice_club_solved;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'coding_practice_club_posts') then
    alter publication supabase_realtime
      add table public.coding_practice_club_posts;
  end if;
end $$;

create or replace function public.my_coding_practice_clubs(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_practice_club_enabled() then
    return jsonb_build_object('enabled', false,
      'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('coding_practice_club_views');
    perform public.bump_daily_stat('coding_practice_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name,
        'topic', t.topic,
        'goalProblems', t.weekly_goal_problems,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case when t.closed_at is not null
          then 'closed' else 'open' end,
        'weekProblems', coalesce((
          select sum(s.problems)
            from public.coding_practice_club_solved s
           where s.club_id = t.id
             and s.created_at >= public.jam_club_week_start()), 0),
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by,
            'weekProblems', coalesce((
              select sum(s.problems)
                from public.coding_practice_club_solved s
               where s.club_id = t.id
                 and s.user_id = m.user_id
                 and s.created_at
                   >= public.jam_club_week_start()), 0))
            order by m.joined_at)
          from public.coding_practice_club_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.club_id = t.id), '[]'::jsonb),
        'solved', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'username', p.username,
            'isMe', s.user_id = v_me,
            'problems', s.problems, 'problem', s.problem,
            'createdAt', s.created_at)
            order by s.created_at)
          from public.coding_practice_club_solved s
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
          from public.coding_practice_club_posts n
          left join public.user_profiles p on p.id = n.user_id
          where n.club_id = t.id), '[]'::jsonb))
        order by t.created_at)
      from public.coding_practice_clubs t
      where public.is_coding_practice_club_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_practice_clubs(boolean)
  from public, anon;
grant execute on function public.my_coding_practice_clubs(boolean)
  to authenticated;

create or replace function public.create_coding_practice_club(
  p_name text, p_topic text, p_goal_problems integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := trim(coalesce(p_name, ''));
  v_topic text := trim(coalesce(p_topic, ''));
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_practice_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 60
     or char_length(v_topic) not between 1 and 80
     or coalesce(p_goal_problems, 0) not between 1 and 1000 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.coding_practice_clubs
        (code, created_by, name, topic, weekly_goal_problems)
      values (v_code, v_me, v_name, v_topic, p_goal_problems)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.coding_practice_club_members (club_id, user_id)
  values (v_id, v_me);
  perform public.bump_lifetime_stat('coding_practice_clubs_created');
  perform public.bump_daily_stat('coding_practice_clubs_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_coding_practice_club(
  text, text, integer) from public, anon;
grant execute on function public.create_coding_practice_club(
  text, text, integer) to authenticated;

create or replace function public.join_coding_practice_club(p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_club public.coding_practice_clubs%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_practice_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_club from public.coding_practice_clubs t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.closed_at is null;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_coding_practice_club_member(v_club.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.coding_practice_club_members m
   where m.club_id = v_club.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.coding_practice_club_members (club_id, user_id)
  values (v_club.id, v_me)
  on conflict (club_id, user_id) do nothing;
  perform public.bump_lifetime_stat('coding_practice_club_joins');
  perform public.bump_daily_stat('coding_practice_club_joins');
  return jsonb_build_object('ok', true, 'id', v_club.id);
end;
$$;
revoke all on function public.join_coding_practice_club(text)
  from public, anon;
grant execute on function public.join_coding_practice_club(text)
  to authenticated;

-- The creator sets the weekly goal.
create or replace function public.set_coding_practice_club_goal(
  p_club uuid, p_goal_problems integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_practice_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_goal_problems, 0) not between 1 and 1000 then
    return jsonb_build_object('ok', false);
  end if;
  update public.coding_practice_clubs t
     set weekly_goal_problems = p_goal_problems
   where t.id = p_club and t.closed_at is null
     and t.created_by = v_me;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_coding_practice_club_goal(
  uuid, integer) from public, anon;
grant execute on function public.set_coding_practice_club_goal(
  uuid, integer) to authenticated;

-- Log your own solved problems towards the weekly goal.
create or replace function public.log_coding_practice_club_solved(
  p_club uuid, p_problems integer, p_problem text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_problem text := trim(coalesce(p_problem, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_practice_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_problems, 0) not between 1 and 100
     or char_length(v_problem) not between 1 and 120
     or not public.is_coding_practice_club_member(p_club, v_me)
     or exists (select 1 from public.coding_practice_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_practice_club_solved
    (club_id, user_id, problems, problem)
  values (p_club, v_me, p_problems, v_problem)
  returning id into v_id;
  perform public.bump_lifetime_stat('coding_practice_club_solved');
  perform public.bump_daily_stat('coding_practice_club_solved');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.log_coding_practice_club_solved(
  uuid, integer, text) from public, anon;
grant execute on function public.log_coding_practice_club_solved(
  uuid, integer, text) to authenticated;

-- Deleting your own solved entry always works.
create or replace function public.delete_coding_practice_club_solved(
  p_entry uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.coding_practice_club_solved s
   where s.id = p_entry and s.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_coding_practice_club_solved(uuid)
  from public, anon;
grant execute on function public.delete_coding_practice_club_solved(uuid)
  to authenticated;

create or replace function public.add_coding_practice_club_post(
  p_club uuid, p_kind text, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.coding_practice_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_kind, '') not in ('note', 'question')
     or char_length(v_body) not between 1 and 500
     or not public.is_coding_practice_club_member(p_club, v_me)
     or exists (select 1 from public.coding_practice_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.coding_practice_club_posts
    (club_id, user_id, kind, body)
  values (p_club, v_me, p_kind, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('coding_practice_club_posts');
  perform public.bump_daily_stat('coding_practice_club_posts');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_coding_practice_club_post(
  uuid, text, text) from public, anon;
grant execute on function public.add_coding_practice_club_post(
  uuid, text, text) to authenticated;

-- The author or the club creator marks a question answered
-- (or reopens it). Always works for your own question.
create or replace function
  public.set_coding_practice_club_post_answered(
    p_post uuid, p_answered boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  update public.coding_practice_club_posts n
     set answered_at = case when coalesce(p_answered, true)
       then now() else null end
    from public.coding_practice_clubs t
   where n.id = p_post and n.kind = 'question'
     and t.id = n.club_id
     and (n.user_id = v_me or t.created_by = v_me);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_coding_practice_club_post_answered(
  uuid, boolean) from public, anon;
grant execute on function public.set_coding_practice_club_post_answered(
  uuid, boolean) to authenticated;

-- Deleting your own board post always works.
create or replace function public.delete_coding_practice_club_post(
  p_post uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.coding_practice_club_posts n
   where n.id = p_post and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_coding_practice_club_post(uuid)
  from public, anon;
grant execute on function public.delete_coding_practice_club_post(uuid)
  to authenticated;

-- Leaving always works; the creator closes instead so the
-- club stays on everyone's list as closed.
create or replace function public.leave_coding_practice_club(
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
    from public.coding_practice_clubs t where t.id = p_club;
  if v_creator is null
     or not public.is_coding_practice_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.coding_practice_clubs t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_club;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.coding_practice_club_members m
   where m.club_id = p_club and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_coding_practice_club(uuid)
  from public, anon;
grant execute on function public.leave_coding_practice_club(uuid)
  to authenticated;

create or replace function public.admin_coding_practice_club_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'practiceClubViews',
      public.lifetime_stat('coding_practice_club_views'),
    'practiceClubViewsToday',
      public.daily_stat('coding_practice_club_views'),
    'practiceClubsCreated',
      public.lifetime_stat('coding_practice_clubs_created'),
    'practiceClubsCreatedToday',
      public.daily_stat('coding_practice_clubs_created'),
    'practiceClubsOpenNow', (select count(*)
      from public.coding_practice_clubs where closed_at is null),
    'practiceClubMembersNow', (select count(*)
      from public.coding_practice_club_members),
    'practiceClubJoins',
      public.lifetime_stat('coding_practice_club_joins'),
    'practiceClubJoinsToday',
      public.daily_stat('coding_practice_club_joins'),
    'practiceClubSolvedNow', (select count(*)
      from public.coding_practice_club_solved),
    'practiceClubSolvedAdded',
      public.lifetime_stat('coding_practice_club_solved'),
    'practiceClubSolvedToday',
      public.daily_stat('coding_practice_club_solved'),
    'practiceClubPostsNow', (select count(*)
      from public.coding_practice_club_posts),
    'practiceClubPostsAdded',
      public.lifetime_stat('coding_practice_club_posts'),
    'practiceClubQuestionsNow', (select count(*)
      from public.coding_practice_club_posts where kind = 'question'),
    'practiceClubsGoalMetNow', (select count(*)
      from public.coding_practice_clubs t
      where t.closed_at is null and coalesce((
        select sum(s.problems)
          from public.coding_practice_club_solved s
         where s.club_id = t.id
           and s.created_at >= public.jam_club_week_start()), 0)
         >= t.weekly_goal_problems));
end;
$$;
revoke all on function public.admin_coding_practice_club_stats()
  from public, anon;
grant execute on function public.admin_coding_practice_club_stats()
  to authenticated;

-- Copy revision club: member-checked, count-only,
-- members/sessions/posts counted from the real club.
-- Needs the revision club on.
create or replace function
  public.revision_club_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.revision_club_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'revision_club_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.revision_club_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_revision_club_copy(p_club uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_sessions integer;
  v_posts integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.revision_club_copy_enabled()
     or not public.is_revision_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.revision_club_members m
   where m.club_id = p_club;
  select count(*) into v_sessions
    from public.revision_club_sessions s
   where s.club_id = p_club
     and s.created_at >= public.jam_club_week_start();
  select count(*) into v_posts
    from public.revision_club_posts n
   where n.club_id = p_club;
  perform public.bump_lifetime_stat('revision_club_copies');
  perform public.bump_daily_stat('revision_club_copies');
  perform public.bump_lifetime_stat(
    'revision_club_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'revision_club_copy_sessions', v_sessions);
  perform public.bump_lifetime_stat(
    'revision_club_copy_posts', v_posts);
  return jsonb_build_object('ok', true,
    'members', v_members,
    'sessions', v_sessions, 'posts', v_posts);
end;
$$;
revoke all on function public.record_revision_club_copy(uuid)
  from public, anon;
grant execute on function public.record_revision_club_copy(uuid)
  to authenticated;

create or replace function
  public.admin_revision_club_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'revisionClubCopies',
      public.lifetime_stat('revision_club_copies'),
    'revisionClubCopiesToday',
      public.daily_stat('revision_club_copies'),
    'revisionClubCopyMembers', public.lifetime_stat(
      'revision_club_copy_members'),
    'revisionClubCopySessions', public.lifetime_stat(
      'revision_club_copy_sessions'),
    'revisionClubCopyPosts', public.lifetime_stat(
      'revision_club_copy_posts'));
end;
$$;
revoke all on function
  public.admin_revision_club_copy_stats()
  from public, anon;
grant execute on function
  public.admin_revision_club_copy_stats()
  to authenticated;

-- Same revision club read as v556, plus whether copying
-- is on so the button stays honest if Admin toggles
-- mid-session.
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
      'copyEnabled', false, 'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('revision_club_views');
    perform public.bump_daily_stat('revision_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.revision_club_copy_enabled(),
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

notify pgrst, 'reload schema';
