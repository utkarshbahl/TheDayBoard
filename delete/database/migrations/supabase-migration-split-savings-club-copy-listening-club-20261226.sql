-- Split group savings club (v555 BIG) + Jam copy listening
-- club (v555 SMALL). Save towards one goal together:
-- create a club (name, goal amount, target date), join by
-- code, members by @username log contributions, progress
-- and per-member totals, club notes. Member-only reads
-- (RLS), RPC-only writes, no public counts; Admin sees
-- counts only. Copying a listening club is clipboard-only;
-- the server records counts from the real club after a
-- membership check, never the text. Lifetime counters only
-- ever grow. Labels/limits mirror SPLIT.savingsClub and
-- LISTENING.club.copy.

insert into public.site_settings (key, value) values
  ('split_savings_club_enabled', 'true'),
  ('jam_listening_club_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_savings_club_views', 0),
  ('split_savings_clubs_created', 0),
  ('split_savings_club_joins', 0),
  ('split_savings_club_contributions', 0),
  ('split_savings_club_notes', 0),
  ('jam_listening_club_copies', 0),
  ('jam_listening_club_copy_members', 0),
  ('jam_listening_club_copy_logs', 0),
  ('jam_listening_club_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.split_savings_clubs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  goal_amount numeric(14, 2) not null
    check (goal_amount > 0 and goal_amount <= 100000000),
  target_date date,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.split_savings_club_members (
  club_id uuid not null
    references public.split_savings_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index if not exists split_savings_club_members_user_idx
  on public.split_savings_club_members (user_id, club_id);
create table if not exists public.split_savings_club_contributions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.split_savings_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  amount numeric(14, 2) not null
    check (amount > 0 and amount <= 100000000),
  created_at timestamptz not null default now()
);
create index if not exists split_savings_club_contributions_club_idx
  on public.split_savings_club_contributions (club_id, created_at);
create table if not exists public.split_savings_club_notes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.split_savings_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists split_savings_club_notes_club_idx
  on public.split_savings_club_notes (club_id, created_at);

create or replace function public.split_savings_club_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_savings_club_enabled'
      and value = 'false');
$$;
revoke all on function public.split_savings_club_enabled()
  from public, anon, authenticated;

create or replace function public.is_split_savings_club_member(
  p_club uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.split_savings_club_members
    where club_id = p_club and user_id = p_user);
$$;
revoke all on function
  public.is_split_savings_club_member(uuid, uuid)
  from public, anon, authenticated;

alter table public.split_savings_clubs enable row level security;
alter table public.split_savings_club_members
  enable row level security;
alter table public.split_savings_club_contributions
  enable row level security;
alter table public.split_savings_club_notes
  enable row level security;
revoke all on public.split_savings_clubs
  from public, anon, authenticated;
revoke all on public.split_savings_club_members
  from public, anon, authenticated;
revoke all on public.split_savings_club_contributions
  from public, anon, authenticated;
revoke all on public.split_savings_club_notes
  from public, anon, authenticated;
grant select on public.split_savings_clubs to authenticated;
grant select on public.split_savings_club_members to authenticated;
grant select on public.split_savings_club_contributions
  to authenticated;
grant select on public.split_savings_club_notes to authenticated;
drop policy if exists "Savings club members only"
  on public.split_savings_clubs;
create policy "Savings club members only"
  on public.split_savings_clubs for select to authenticated
  using (public.is_split_savings_club_member(
    id, (select auth.uid())));
drop policy if exists "Savings club members only"
  on public.split_savings_club_members;
create policy "Savings club members only"
  on public.split_savings_club_members for select to authenticated
  using (public.is_split_savings_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Savings club members only"
  on public.split_savings_club_contributions;
create policy "Savings club members only"
  on public.split_savings_club_contributions
  for select to authenticated
  using (public.is_split_savings_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Savings club members only"
  on public.split_savings_club_notes;
create policy "Savings club members only"
  on public.split_savings_club_notes for select to authenticated
  using (public.is_split_savings_club_member(
    club_id, (select auth.uid())));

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
      'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'split_savings_club_views');
    perform public.bump_daily_stat('split_savings_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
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

create or replace function public.create_split_savings_club(
  p_name text, p_goal_amount numeric,
  p_target_date date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := trim(coalesce(p_name, ''));
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 60
     or coalesce(p_goal_amount, 0) <= 0
     or p_goal_amount > 100000000 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.split_savings_clubs
        (code, created_by, name, goal_amount, target_date)
      values (v_code, v_me, v_name,
        round(p_goal_amount, 2), p_target_date)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.split_savings_club_members
    (club_id, user_id) values (v_id, v_me);
  perform public.bump_lifetime_stat(
    'split_savings_clubs_created');
  perform public.bump_daily_stat('split_savings_clubs_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_split_savings_club(
  text, numeric, date) from public, anon;
grant execute on function public.create_split_savings_club(
  text, numeric, date) to authenticated;

create or replace function public.join_split_savings_club(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_club public.split_savings_clubs%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_club from public.split_savings_clubs t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.closed_at is null;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_split_savings_club_member(v_club.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.split_savings_club_members m
   where m.club_id = v_club.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.split_savings_club_members
    (club_id, user_id) values (v_club.id, v_me)
  on conflict (club_id, user_id) do nothing;
  perform public.bump_lifetime_stat('split_savings_club_joins');
  perform public.bump_daily_stat('split_savings_club_joins');
  return jsonb_build_object('ok', true, 'id', v_club.id);
end;
$$;
revoke all on function public.join_split_savings_club(text)
  from public, anon;
grant execute on function public.join_split_savings_club(text)
  to authenticated;

-- The creator sets the goal amount and target date.
create or replace function public.set_split_savings_club_goal(
  p_club uuid, p_goal_amount numeric,
  p_target_date date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_goal_amount, 0) <= 0
     or p_goal_amount > 100000000 then
    return jsonb_build_object('ok', false);
  end if;
  update public.split_savings_clubs t
     set goal_amount = round(p_goal_amount, 2),
         target_date = p_target_date
   where t.id = p_club and t.closed_at is null
     and t.created_by = v_me;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_split_savings_club_goal(
  uuid, numeric, date) from public, anon;
grant execute on function public.set_split_savings_club_goal(
  uuid, numeric, date) to authenticated;

-- Log your own contribution towards the club goal.
create or replace function
  public.log_split_savings_contribution(
    p_club uuid, p_amount numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 100000000
     or not public.is_split_savings_club_member(p_club, v_me)
     or exists (select 1 from public.split_savings_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.split_savings_club_contributions
    (club_id, user_id, amount)
  values (p_club, v_me, round(p_amount, 2))
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'split_savings_club_contributions');
  perform public.bump_daily_stat(
    'split_savings_club_contributions');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.log_split_savings_contribution(uuid, numeric)
  from public, anon;
grant execute on function
  public.log_split_savings_contribution(uuid, numeric)
  to authenticated;

-- Deleting your own contribution always works.
create or replace function
  public.delete_split_savings_contribution(p_contribution uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.split_savings_club_contributions c
   where c.id = p_contribution and c.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_split_savings_contribution(uuid)
  from public, anon;
grant execute on function
  public.delete_split_savings_contribution(uuid)
  to authenticated;

create or replace function public.add_split_savings_club_note(
  p_club uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.split_savings_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_split_savings_club_member(p_club, v_me)
     or exists (select 1 from public.split_savings_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.split_savings_club_notes
    (club_id, user_id, body)
  values (p_club, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('split_savings_club_notes');
  perform public.bump_daily_stat('split_savings_club_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_split_savings_club_note(
  uuid, text) from public, anon;
grant execute on function public.add_split_savings_club_note(
  uuid, text) to authenticated;

create or replace function public.delete_split_savings_club_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.split_savings_club_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_split_savings_club_note(uuid)
  from public, anon;
grant execute on function public.delete_split_savings_club_note(uuid)
  to authenticated;

-- Leaving always works; the creator closes instead so the
-- club stays on everyone's list as closed.
create or replace function public.leave_split_savings_club(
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
    from public.split_savings_clubs t where t.id = p_club;
  if v_creator is null
     or not public.is_split_savings_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.split_savings_clubs t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_club;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.split_savings_club_members m
   where m.club_id = p_club and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_split_savings_club(uuid)
  from public, anon;
grant execute on function public.leave_split_savings_club(uuid)
  to authenticated;

create or replace function public.admin_split_savings_club_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'savingsClubViews',
      public.lifetime_stat('split_savings_club_views'),
    'savingsClubViewsToday',
      public.daily_stat('split_savings_club_views'),
    'savingsClubsCreated',
      public.lifetime_stat('split_savings_clubs_created'),
    'savingsClubsCreatedToday',
      public.daily_stat('split_savings_clubs_created'),
    'savingsClubsOpenNow', (select count(*)
      from public.split_savings_clubs
      where closed_at is null),
    'savingsClubMembersNow', (select count(*)
      from public.split_savings_club_members),
    'savingsClubJoins',
      public.lifetime_stat('split_savings_club_joins'),
    'savingsClubJoinsToday',
      public.daily_stat('split_savings_club_joins'),
    'savingsClubContributionsNow', (select count(*)
      from public.split_savings_club_contributions),
    'savingsClubContributionsAdded', public.lifetime_stat(
      'split_savings_club_contributions'),
    'savingsClubNotesNow', (select count(*)
      from public.split_savings_club_notes),
    'savingsClubNotesAdded',
      public.lifetime_stat('split_savings_club_notes'),
    'savingsClubsReachedNow', (select count(*)
      from public.split_savings_clubs t
      where coalesce((
        select sum(c.amount)
          from public.split_savings_club_contributions c
         where c.club_id = t.id), 0) >= t.goal_amount));
end;
$$;
revoke all on function public.admin_split_savings_club_stats()
  from public, anon;
grant execute on function public.admin_split_savings_club_stats()
  to authenticated;

-- Copy listening club: member-checked, count-only,
-- members/week logs/notes counted from the real club.
-- Needs the listening club on.
create or replace function
  public.jam_listening_club_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_listening_club_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'jam_listening_club_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.jam_listening_club_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_jam_listening_club_copy(p_club uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_logs integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_copy_enabled()
     or not public.is_jam_listening_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.jam_listening_club_members m
   where m.club_id = p_club;
  select count(*) into v_logs
    from public.jam_listening_club_logs g
   where g.club_id = p_club
     and g.created_at >= public.jam_club_week_start();
  select count(*) into v_notes
    from public.jam_listening_club_notes n
   where n.club_id = p_club;
  perform public.bump_lifetime_stat('jam_listening_club_copies');
  perform public.bump_daily_stat('jam_listening_club_copies');
  perform public.bump_lifetime_stat(
    'jam_listening_club_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'jam_listening_club_copy_logs', v_logs);
  perform public.bump_lifetime_stat(
    'jam_listening_club_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'logs', v_logs, 'notes', v_notes);
end;
$$;
revoke all on function public.record_jam_listening_club_copy(uuid)
  from public, anon;
grant execute on function public.record_jam_listening_club_copy(uuid)
  to authenticated;

create or replace function
  public.admin_jam_listening_club_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubCopies',
      public.lifetime_stat('jam_listening_club_copies'),
    'clubCopiesToday',
      public.daily_stat('jam_listening_club_copies'),
    'clubCopyMembers', public.lifetime_stat(
      'jam_listening_club_copy_members'),
    'clubCopyLogs', public.lifetime_stat(
      'jam_listening_club_copy_logs'),
    'clubCopyNotes', public.lifetime_stat(
      'jam_listening_club_copy_notes'));
end;
$$;
revoke all on function public.admin_jam_listening_club_copy_stats()
  from public, anon;
grant execute on function public.admin_jam_listening_club_copy_stats()
  to authenticated;

-- Same club read as v554, plus whether copying is on so
-- the button stays honest if Admin toggles mid-session.
create or replace function public.my_jam_listening_clubs(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'jam_listening_club_views');
    perform public.bump_daily_stat('jam_listening_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.jam_listening_club_copy_enabled(),
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'name', t.name,
        'goalMinutes', t.weekly_goal_minutes,
        'playlistId', t.playlist_id,
        'playlistName', pl.name,
        'playlistCode', pl.share_code,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case when t.closed_at is not null
          then 'closed' else 'open' end,
        'roomCode', case when exists (
            select 1 from public.listening_rooms r
             where r.code = t.room_code
               and r.expires_at > now())
          then t.room_code else null end,
        'weekMinutes', coalesce((
          select sum(g.minutes)
            from public.jam_listening_club_logs g
           where g.club_id = t.id
             and g.created_at >= public.jam_club_week_start()),
          0),
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.jam_listening_club_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.club_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.jam_listening_club_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.club_id = t.id), '[]'::jsonb),
        'weekLogs', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', g.id, 'username', p.username,
            'isMe', g.user_id = v_me,
            'minutes', g.minutes,
            'createdAt', g.created_at)
            order by g.created_at)
          from public.jam_listening_club_logs g
          left join public.user_profiles p on p.id = g.user_id
          where g.club_id = t.id
            and g.created_at >= public.jam_club_week_start()),
          '[]'::jsonb))
        order by t.created_at)
      from public.jam_listening_clubs t
      left join public.jam_playlists pl on pl.id = t.playlist_id
      where public.is_jam_listening_club_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_jam_listening_clubs(boolean)
  from public, anon;
grant execute on function public.my_jam_listening_clubs(boolean)
  to authenticated;

notify pgrst, 'reload schema';
