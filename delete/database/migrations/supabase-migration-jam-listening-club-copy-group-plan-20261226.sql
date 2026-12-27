-- Jam group listening club (v554 BIG) + Dates copy group
-- plan (v554 SMALL). A persistent listening club (not one
-- room): create a club, join by code, members by @username,
-- a club playlist linked from your own playlists, a weekly
-- listening goal together (members log minutes listened
-- together, Mon-Sun IST progress), club notes/board, and
-- start a Jam room from the club (queues the linked
-- playlist into a fresh room). Member-only reads (RLS),
-- RPC-only writes, no public counts; Admin sees counts
-- only. Copying a group plan is clipboard-only; the server
-- records counts from the real plan after a membership
-- check, never the text. Lifetime counters only ever grow.
-- Labels/limits mirror LISTENING.club and
-- DATES.groupPlan.copy.

insert into public.site_settings (key, value) values
  ('jam_listening_club_enabled', 'true'),
  ('dates_group_plan_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('jam_listening_club_views', 0),
  ('jam_listening_clubs_created', 0),
  ('jam_listening_club_joins', 0),
  ('jam_listening_club_notes', 0),
  ('jam_listening_club_logs', 0),
  ('jam_listening_club_log_minutes', 0),
  ('jam_listening_club_room_starts', 0),
  ('jam_listening_club_playlist_links', 0),
  ('dates_group_plan_copies', 0),
  ('dates_group_plan_copy_members', 0),
  ('dates_group_plan_copy_items', 0),
  ('dates_group_plan_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.jam_listening_clubs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  weekly_goal_minutes integer not null default 180
    check (weekly_goal_minutes between 10 and 10080),
  playlist_id uuid references public.jam_playlists (id)
    on delete set null,
  room_code text,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.jam_listening_club_members (
  club_id uuid not null
    references public.jam_listening_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index if not exists jam_listening_club_members_user_idx
  on public.jam_listening_club_members (user_id, club_id);
create table if not exists public.jam_listening_club_notes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.jam_listening_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists jam_listening_club_notes_club_idx
  on public.jam_listening_club_notes (club_id, created_at);
create table if not exists public.jam_listening_club_logs (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null
    references public.jam_listening_clubs (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  minutes integer not null check (minutes between 1 and 600),
  created_at timestamptz not null default now()
);
create index if not exists jam_listening_club_logs_club_idx
  on public.jam_listening_club_logs (club_id, created_at);

create or replace function public.jam_listening_club_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_listening_club_enabled'
      and value = 'false');
$$;
revoke all on function public.jam_listening_club_enabled()
  from public, anon, authenticated;

create or replace function public.is_jam_listening_club_member(
  p_club uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.jam_listening_club_members
    where club_id = p_club and user_id = p_user);
$$;
revoke all on function
  public.is_jam_listening_club_member(uuid, uuid)
  from public, anon, authenticated;

-- Monday 00:00 IST of the current week, as a timestamptz.
create or replace function public.jam_club_week_start()
returns timestamptz language sql stable security definer
set search_path = '' as $$
  select (date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::timestamp
    at time zone 'Asia/Kolkata');
$$;
revoke all on function public.jam_club_week_start()
  from public, anon, authenticated;

alter table public.jam_listening_clubs enable row level security;
alter table public.jam_listening_club_members
  enable row level security;
alter table public.jam_listening_club_notes
  enable row level security;
alter table public.jam_listening_club_logs
  enable row level security;
revoke all on public.jam_listening_clubs
  from public, anon, authenticated;
revoke all on public.jam_listening_club_members
  from public, anon, authenticated;
revoke all on public.jam_listening_club_notes
  from public, anon, authenticated;
revoke all on public.jam_listening_club_logs
  from public, anon, authenticated;
grant select on public.jam_listening_clubs to authenticated;
grant select on public.jam_listening_club_members to authenticated;
grant select on public.jam_listening_club_notes to authenticated;
grant select on public.jam_listening_club_logs to authenticated;
drop policy if exists "Listening club members only"
  on public.jam_listening_clubs;
create policy "Listening club members only"
  on public.jam_listening_clubs for select to authenticated
  using (public.is_jam_listening_club_member(
    id, (select auth.uid())));
drop policy if exists "Listening club members only"
  on public.jam_listening_club_members;
create policy "Listening club members only"
  on public.jam_listening_club_members for select to authenticated
  using (public.is_jam_listening_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Listening club members only"
  on public.jam_listening_club_notes;
create policy "Listening club members only"
  on public.jam_listening_club_notes for select to authenticated
  using (public.is_jam_listening_club_member(
    club_id, (select auth.uid())));
drop policy if exists "Listening club members only"
  on public.jam_listening_club_logs;
create policy "Listening club members only"
  on public.jam_listening_club_logs for select to authenticated
  using (public.is_jam_listening_club_member(
    club_id, (select auth.uid())));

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
      'clubs', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'jam_listening_club_views');
    perform public.bump_daily_stat('jam_listening_club_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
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

-- Create a club; the linked playlist, when given, must be
-- your own playlist.
create or replace function public.create_jam_listening_club(
  p_name text, p_goal_minutes integer default 180,
  p_playlist_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := trim(coalesce(p_name, ''));
  v_goal integer := coalesce(p_goal_minutes, 180);
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_name) not between 1 and 60
     or v_goal not between 10 and 10080 then
    return jsonb_build_object('ok', false);
  end if;
  if p_playlist_id is not null and not exists (
      select 1 from public.jam_playlists pl
       where pl.id = p_playlist_id and pl.owner_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.jam_listening_clubs
        (code, created_by, name, weekly_goal_minutes,
         playlist_id)
      values (v_code, v_me, v_name, v_goal, p_playlist_id)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.jam_listening_club_members
    (club_id, user_id) values (v_id, v_me);
  perform public.bump_lifetime_stat(
    'jam_listening_clubs_created');
  perform public.bump_daily_stat('jam_listening_clubs_created');
  if p_playlist_id is not null then
    perform public.bump_lifetime_stat(
      'jam_listening_club_playlist_links');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_jam_listening_club(
  text, integer, uuid) from public, anon;
grant execute on function public.create_jam_listening_club(
  text, integer, uuid) to authenticated;

create or replace function public.join_jam_listening_club(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_club public.jam_listening_clubs%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_club from public.jam_listening_clubs t
   where t.code = upper(trim(coalesce(p_code, '')))
     and t.closed_at is null;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_jam_listening_club_member(v_club.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.jam_listening_club_members m
   where m.club_id = v_club.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.jam_listening_club_members
    (club_id, user_id) values (v_club.id, v_me)
  on conflict (club_id, user_id) do nothing;
  perform public.bump_lifetime_stat('jam_listening_club_joins');
  perform public.bump_daily_stat('jam_listening_club_joins');
  return jsonb_build_object('ok', true, 'id', v_club.id);
end;
$$;
revoke all on function public.join_jam_listening_club(text)
  from public, anon;
grant execute on function public.join_jam_listening_club(text)
  to authenticated;

-- Link (or unlink) one of your own playlists as the club
-- playlist; any member can link their own.
create or replace function public.set_jam_club_playlist(
  p_club uuid, p_playlist_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_playlist_id is not null and not exists (
      select 1 from public.jam_playlists pl
       where pl.id = p_playlist_id and pl.owner_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  update public.jam_listening_clubs t
     set playlist_id = p_playlist_id
   where t.id = p_club and t.closed_at is null
     and public.is_jam_listening_club_member(t.id, v_me);
  get diagnostics v_updated = row_count;
  if v_updated > 0 and p_playlist_id is not null then
    perform public.bump_lifetime_stat(
      'jam_listening_club_playlist_links');
  end if;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_jam_club_playlist(uuid, uuid)
  from public, anon;
grant execute on function public.set_jam_club_playlist(uuid, uuid)
  to authenticated;

-- The creator sets the weekly goal together.
create or replace function public.set_jam_club_goal(
  p_club uuid, p_goal_minutes integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_goal_minutes, 0) not between 10 and 10080 then
    return jsonb_build_object('ok', false);
  end if;
  update public.jam_listening_clubs t
     set weekly_goal_minutes = p_goal_minutes
   where t.id = p_club and t.closed_at is null
     and t.created_by = v_me;
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function public.set_jam_club_goal(uuid, integer)
  from public, anon;
grant execute on function public.set_jam_club_goal(uuid, integer)
  to authenticated;

-- Log minutes listened together towards the weekly goal.
create or replace function public.log_jam_club_minutes(
  p_club uuid, p_minutes integer)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if coalesce(p_minutes, 0) not between 1 and 600
     or not public.is_jam_listening_club_member(p_club, v_me)
     or exists (select 1 from public.jam_listening_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.jam_listening_club_logs
    (club_id, user_id, minutes)
  values (p_club, v_me, p_minutes)
  returning id into v_id;
  perform public.bump_lifetime_stat('jam_listening_club_logs');
  perform public.bump_daily_stat('jam_listening_club_logs');
  perform public.bump_lifetime_stat(
    'jam_listening_club_log_minutes', p_minutes);
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.log_jam_club_minutes(uuid, integer)
  from public, anon;
grant execute on function public.log_jam_club_minutes(uuid, integer)
  to authenticated;

-- Deleting your own log always works.
create or replace function public.delete_jam_club_log(
  p_log uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.jam_listening_club_logs g
   where g.id = p_log and g.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_jam_club_log(uuid)
  from public, anon;
grant execute on function public.delete_jam_club_log(uuid)
  to authenticated;

create or replace function public.add_jam_club_note(
  p_club uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_jam_listening_club_member(p_club, v_me)
     or exists (select 1 from public.jam_listening_clubs t
       where t.id = p_club and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.jam_listening_club_notes
    (club_id, user_id, body)
  values (p_club, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('jam_listening_club_notes');
  perform public.bump_daily_stat('jam_listening_club_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.add_jam_club_note(uuid, text)
  from public, anon;
grant execute on function public.add_jam_club_note(uuid, text)
  to authenticated;

create or replace function public.delete_jam_club_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.jam_listening_club_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_jam_club_note(uuid)
  from public, anon;
grant execute on function public.delete_jam_club_note(uuid)
  to authenticated;

-- Leaving always works; the creator closes instead so the
-- club stays on everyone's list as closed.
create or replace function public.leave_jam_listening_club(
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
    from public.jam_listening_clubs t where t.id = p_club;
  if v_creator is null
     or not public.is_jam_listening_club_member(p_club, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.jam_listening_clubs t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_club;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.jam_listening_club_members m
   where m.club_id = p_club and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_jam_listening_club(uuid)
  from public, anon;
grant execute on function public.leave_jam_listening_club(uuid)
  to authenticated;

-- Start a Jam room from the club: any member starts (or
-- reuses their live room); a fresh room gets the linked
-- club playlist queued. The club remembers the live room
-- code so members can join it from the club.
create or replace function public.start_jam_club_room(
  p_club uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_club public.jam_listening_clubs%rowtype;
  v_room public.listening_rooms%rowtype;
  v_name text;
  v_base double precision;
  v_queued integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.jam_listening_club_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_club from public.jam_listening_clubs t
   where t.id = p_club and t.closed_at is null
     and public.is_jam_listening_club_member(t.id, v_me)
   for update;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  select '@' || username into v_name from public.user_profiles
   where id = v_me;
  select * into v_room from public.create_listening_room(
    coalesce(v_name, 'Listener'));
  if v_room.code is null then
    return jsonb_build_object('ok', false);
  end if;
  if v_club.room_code is distinct from v_room.code
     and v_club.playlist_id is not null then
    select coalesce(max(sort_order),
      extract(epoch from now()) * 1000) into v_base
      from public.listening_queue where room_code = v_room.code;
    insert into public.listening_queue
      (room_code, added_by, added_by_name, provider, video_id,
       track_url, track_title, track_subtitle, track_thumbnail,
       duration_seconds, sort_order)
    select v_room.code, v_me, coalesce(v_name, 'Listener'),
      'youtube', i.video_id, i.track_url, i.track_title,
      i.track_subtitle, i.track_thumbnail,
      i.duration_seconds, v_base + (i.position + 1) * 1000
    from public.jam_playlist_items i
    where i.playlist_id = v_club.playlist_id
      and coalesce(i.track_url, '') <> ''
    on conflict do nothing;
    get diagnostics v_queued = row_count;
  end if;
  update public.jam_listening_clubs t
     set room_code = v_room.code where t.id = p_club;
  perform public.bump_lifetime_stat(
    'jam_listening_club_room_starts');
  perform public.bump_daily_stat(
    'jam_listening_club_room_starts');
  return jsonb_build_object('ok', true,
    'roomCode', v_room.code, 'queued', v_queued);
end;
$$;
revoke all on function public.start_jam_club_room(uuid)
  from public, anon;
grant execute on function public.start_jam_club_room(uuid)
  to authenticated;

create or replace function public.admin_jam_listening_club_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubViews',
      public.lifetime_stat('jam_listening_club_views'),
    'clubViewsToday',
      public.daily_stat('jam_listening_club_views'),
    'clubsCreated',
      public.lifetime_stat('jam_listening_clubs_created'),
    'clubsCreatedToday',
      public.daily_stat('jam_listening_clubs_created'),
    'clubsOpenNow', (select count(*)
      from public.jam_listening_clubs
      where closed_at is null),
    'clubMembersNow', (select count(*)
      from public.jam_listening_club_members),
    'clubJoins',
      public.lifetime_stat('jam_listening_club_joins'),
    'clubJoinsToday',
      public.daily_stat('jam_listening_club_joins'),
    'clubsWithPlaylistNow', (select count(*)
      from public.jam_listening_clubs
      where playlist_id is not null),
    'clubPlaylistLinks', public.lifetime_stat(
      'jam_listening_club_playlist_links'),
    'clubNotesNow', (select count(*)
      from public.jam_listening_club_notes),
    'clubNotesAdded',
      public.lifetime_stat('jam_listening_club_notes'),
    'clubLogsAdded',
      public.lifetime_stat('jam_listening_club_logs'),
    'clubMinutesLogged', public.lifetime_stat(
      'jam_listening_club_log_minutes'),
    'clubRoomStarts', public.lifetime_stat(
      'jam_listening_club_room_starts'),
    'clubRoomStartsToday', public.daily_stat(
      'jam_listening_club_room_starts'),
    'clubGoalsMetThisWeek', (select count(*)
      from public.jam_listening_clubs t
      where t.closed_at is null and coalesce((
        select sum(g.minutes)
          from public.jam_listening_club_logs g
         where g.club_id = t.id
           and g.created_at >= public.jam_club_week_start()),
        0) >= t.weekly_goal_minutes));
end;
$$;
revoke all on function public.admin_jam_listening_club_stats()
  from public, anon;
grant execute on function public.admin_jam_listening_club_stats()
  to authenticated;

-- Copy group plan: member-checked, count-only, members/
-- items/notes counted from the real plan. Needs the group
-- plan on.
create or replace function
  public.dates_group_plan_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_group_plan_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'dates_group_plan_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.dates_group_plan_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_dates_group_plan_copy(p_plan uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_items integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_copy_enabled()
     or not public.is_dates_group_plan_member(p_plan, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.dates_group_plan_members m
   where m.plan_id = p_plan;
  select count(*) into v_items
    from public.dates_group_plan_items k
   where k.plan_id = p_plan;
  select count(*) into v_notes
    from public.dates_group_plan_notes n
   where n.plan_id = p_plan;
  perform public.bump_lifetime_stat('dates_group_plan_copies');
  perform public.bump_daily_stat('dates_group_plan_copies');
  perform public.bump_lifetime_stat(
    'dates_group_plan_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'dates_group_plan_copy_items', v_items);
  perform public.bump_lifetime_stat(
    'dates_group_plan_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'items', v_items,
    'notes', v_notes);
end;
$$;
revoke all on function public.record_dates_group_plan_copy(uuid)
  from public, anon;
grant execute on function public.record_dates_group_plan_copy(uuid)
  to authenticated;

create or replace function
  public.admin_dates_group_plan_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlanCopies',
      public.lifetime_stat('dates_group_plan_copies'),
    'groupPlanCopiesToday',
      public.daily_stat('dates_group_plan_copies'),
    'groupPlanCopyMembers', public.lifetime_stat(
      'dates_group_plan_copy_members'),
    'groupPlanCopyItems', public.lifetime_stat(
      'dates_group_plan_copy_items'),
    'groupPlanCopyNotes', public.lifetime_stat(
      'dates_group_plan_copy_notes'));
end;
$$;
revoke all on function public.admin_dates_group_plan_copy_stats()
  from public, anon;
grant execute on function public.admin_dates_group_plan_copy_stats()
  to authenticated;

-- Same plan read as v553, plus whether copying is on so
-- the button stays honest if Admin toggles mid-session.
create or replace function public.my_dates_group_plans(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'plans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('dates_group_plan_views');
    perform public.bump_daily_stat('dates_group_plan_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.dates_group_plan_copy_enabled(),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'title', t.title,
        'planDate', t.plan_date, 'sourceKind', t.source_kind,
        'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.closed_at is not null then 'closed'
          when public.dates_group_plan_open(t.id) then 'open'
          else 'past' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.dates_group_plan_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.plan_id = t.id), '[]'::jsonb),
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', k.id, 'title', k.title,
            'done', k.done, 'isMine', k.created_by = v_me,
            'assigneeUsername', p.username)
            order by k.done, k.created_at)
          from public.dates_group_plan_items k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.plan_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.dates_group_plan_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.plan_id = t.id), '[]'::jsonb))
        order by t.plan_date, t.created_at)
      from public.dates_group_plans t
      where public.is_dates_group_plan_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_dates_group_plans(boolean)
  from public, anon;
grant execute on function public.my_dates_group_plans(boolean)
  to authenticated;

notify pgrst, 'reload schema';
