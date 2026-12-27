-- Games friends ladder (v609 BIG) + Mess meal token
-- meal filter (v609 SMALL).
-- Ladder: a signed-in organiser creates a private
-- ladder for a central scored game (higher score is
-- better), invites friends by @username or shares a
-- join code, invitees accept or decline, and every
-- week (Monday-Sunday, Asia/Kolkata) each accepted
-- member's best score from seeded runs (seed = ladder
-- + week, same setup for everyone that week, through
-- the existing game flow) counts in the standings.
-- Standings and past-week history are visible only to
-- the organiser and accepted members (RLS + RPC);
-- invited people see the ladder and organiser only,
-- never scores. The organiser closes the ladder or
-- removes members; members leave. Blocked people are
-- excluded from invites, joins and accepts. Member
-- scores are functional only: no public aggregate
-- counts, no ratings, no reminders, no public board.
-- Filter: plain All/Breakfast/Lunch/Snacks/Dinner in
-- the v608 meal token panel, composing with the
-- Today/My token/Upcoming lists; only a count of
-- filter uses is recorded, never which meal.
-- Lifetime counters only grow. Bounds mirror
-- GAMES.friendsLadder and
-- MESS_MENU.mealToken.mealFilter.

insert into public.site_settings (key, value) values
  ('games_friends_ladder_enabled', 'true'),
  ('mess_meal_token_meal_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('game_friends_ladders_created', 0),
  ('game_friends_ladder_invites', 0),
  ('game_friends_ladder_joins', 0),
  ('game_friends_ladder_accepts', 0),
  ('game_friends_ladder_declines_leaves', 0),
  ('game_friends_ladder_removes', 0),
  ('game_friends_ladder_closes', 0),
  ('game_friends_ladder_scores', 0),
  ('mess_meal_token_meal_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.game_friends_ladders (
  id uuid primary key default gen_random_uuid(),
  organiser_id uuid not null
    references public.user_profiles (id) on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 80),
  game text not null check (game in (
    'typing', 'trivia', 'memory', 'merge', 'snake',
    'mines', 'word')),
  join_code text not null unique
    check (join_code ~ '^[A-Z0-9]{6}$'),
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create table if not exists
  public.game_friends_ladder_members (
  ladder_id uuid not null
    references public.game_friends_ladders (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  status text not null default 'invited'
    check (status in ('invited', 'accepted', 'declined',
      'left', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (ladder_id, user_id)
);
create table if not exists
  public.game_friends_ladder_scores (
  ladder_id uuid not null
    references public.game_friends_ladders (id)
    on delete cascade,
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  week_start date not null
    check (extract(isodow from week_start) = 1),
  best_score numeric not null
    check (best_score >= 0 and best_score <= 100000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (ladder_id, user_id, week_start)
);
create index if not exists
  game_friends_ladder_members_user_idx
  on public.game_friends_ladder_members (user_id, status);
create index if not exists
  game_friends_ladder_scores_ladder_idx
  on public.game_friends_ladder_scores
    (ladder_id, week_start);

alter table public.game_friends_ladders
  enable row level security;
alter table public.game_friends_ladder_members
  enable row level security;
alter table public.game_friends_ladder_scores
  enable row level security;
revoke all on public.game_friends_ladders,
  public.game_friends_ladder_members,
  public.game_friends_ladder_scores
  from public, anon, authenticated;
grant select on public.game_friends_ladders,
  public.game_friends_ladder_members,
  public.game_friends_ladder_scores to authenticated;

-- Visibility for RLS, security definer so policies
-- never recurse. Visible: organiser or invited/accepted
-- member. Member (standings): organiser or accepted.
create or replace function
  public.game_friends_ladder_visible(p_ladder uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.game_friends_ladders l
    where l.id = p_ladder
      and (l.organiser_id = (select auth.uid())
        or exists (select 1
          from public.game_friends_ladder_members m
          where m.ladder_id = l.id
            and m.user_id = (select auth.uid())
            and m.status in ('invited', 'accepted'))));
$$;
revoke all on function
  public.game_friends_ladder_visible(uuid)
  from public, anon, authenticated;
grant execute on function
  public.game_friends_ladder_visible(uuid)
  to authenticated;

create or replace function
  public.game_friends_ladder_member(p_ladder uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.game_friends_ladders l
    where l.id = p_ladder
      and (l.organiser_id = (select auth.uid())
        or exists (select 1
          from public.game_friends_ladder_members m
          where m.ladder_id = l.id
            and m.user_id = (select auth.uid())
            and m.status = 'accepted')));
$$;
revoke all on function
  public.game_friends_ladder_member(uuid)
  from public, anon, authenticated;
grant execute on function
  public.game_friends_ladder_member(uuid)
  to authenticated;

drop policy if exists "Ladders organiser or member"
  on public.game_friends_ladders;
create policy "Ladders organiser or member"
  on public.game_friends_ladders
  for select to authenticated
  using (public.game_friends_ladder_visible(id));
drop policy if exists "Ladder members visible"
  on public.game_friends_ladder_members;
create policy "Ladder members visible"
  on public.game_friends_ladder_members
  for select to authenticated
  using (public.game_friends_ladder_visible(ladder_id));
drop policy if exists "Ladder scores member only"
  on public.game_friends_ladder_scores;
create policy "Ladder scores member only"
  on public.game_friends_ladder_scores
  for select to authenticated
  using (public.game_friends_ladder_member(ladder_id));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'game_friends_ladders',
      'game_friends_ladder_members',
      'game_friends_ladder_scores'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

create or replace function
  public.games_friends_ladder_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'games_friends_ladder_enabled'
      and value = 'false');
$$;
revoke all on function
  public.games_friends_ladder_enabled()
  from public, anon, authenticated;

create or replace function
  public.mess_meal_token_meal_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.mess_meal_token_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'mess_meal_token_meal_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.mess_meal_token_meal_filter_enabled()
  from public, anon, authenticated;

-- Current ladder week: Monday of this week in
-- Asia/Kolkata (date_trunc week starts Monday).
create or replace function
  public.game_friends_ladder_week_start()
returns date language sql stable security definer
set search_path = '' as $$
  select date_trunc('week',
    now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function
  public.game_friends_ladder_week_start()
  from public, anon, authenticated;

-- Blocked either way with the organiser or any
-- accepted member of the ladder.
create or replace function
  public.game_friends_ladder_blocked(
    p_ladder uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.user_blocks b
    join public.game_friends_ladder_members m
      on m.ladder_id = p_ladder and m.status = 'accepted'
    where (b.blocker_id = p_user
        and b.blocked_id = m.user_id)
       or (b.blocker_id = m.user_id
        and b.blocked_id = p_user));
$$;
revoke all on function
  public.game_friends_ladder_blocked(uuid, uuid)
  from public, anon, authenticated;

-- My ladders: organised by me or I am an invited or
-- accepted member. Invited viewers get the organiser
-- and themselves only, and no scores; standings and
-- history go to organiser/accepted members only.
create or replace function
  public.my_game_friends_ladders()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.game_friends_ladder_week_start();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object(
    'enabled', public.games_friends_ladder_enabled(),
    'weekStart', v_week,
    'weekEnd', v_week + 6,
    'ladders', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'game', l.game,
          'joinCode', case when l.organiser_id = v_me
              or exists (select 1
                from public.game_friends_ladder_members mm
                where mm.ladder_id = l.id
                  and mm.user_id = v_me
                  and mm.status = 'accepted')
            then l.join_code else null end,
          'status', l.status,
          'organiserId', l.organiser_id,
          'organiserUsername', coalesce(
            (select '@' || username
             from public.user_profiles
             where id = l.organiser_id), ''),
          'myStatus', (select m.status
            from public.game_friends_ladder_members m
            where m.ladder_id = l.id and m.user_id = v_me),
          'createdAt', l.created_at,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'userId', m.user_id,
                'username', coalesce('@' || pr.username, ''),
                'status', m.status)
              order by case m.status
                  when 'accepted' then 0 else 1 end,
                m.created_at)
            from public.game_friends_ladder_members m
            join public.user_profiles pr
              on pr.id = m.user_id
            where m.ladder_id = l.id
              and m.status in ('invited', 'accepted')
              and (l.organiser_id = v_me
                or exists (select 1
                  from public.game_friends_ladder_members mm
                  where mm.ladder_id = l.id
                    and mm.user_id = v_me
                    and mm.status = 'accepted')
                or m.user_id in (l.organiser_id, v_me))),
            '[]'::jsonb),
          'scores', case when l.organiser_id = v_me
              or exists (select 1
                from public.game_friends_ladder_members mm
                where mm.ladder_id = l.id
                  and mm.user_id = v_me
                  and mm.status = 'accepted')
            then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'userId', s.user_id,
                  'username', coalesce(
                    '@' || pr.username, ''),
                  'weekStart', s.week_start,
                  'bestScore', s.best_score)
                order by s.week_start desc,
                  s.best_score desc)
              from public.game_friends_ladder_scores s
              join public.user_profiles pr
                on pr.id = s.user_id
              join public.game_friends_ladder_members m
                on m.ladder_id = s.ladder_id
                and m.user_id = s.user_id
                and m.status = 'accepted'
              where s.ladder_id = l.id), '[]'::jsonb)
            else '[]'::jsonb end)
        order by l.created_at desc, l.id)
      from public.game_friends_ladders l
      where l.organiser_id = v_me
         or exists (select 1
           from public.game_friends_ladder_members m
           where m.ladder_id = l.id and m.user_id = v_me
             and m.status in ('invited', 'accepted'))),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_game_friends_ladders()
  from public, anon;
grant execute on function public.my_game_friends_ladders()
  to authenticated;

create or replace function
  public.create_game_friends_ladder(
    p_title text, p_game text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.games_friends_ladder_enabled()
     or char_length(btrim(coalesce(p_title, '')))
          not between 1 and 80
     or coalesce(p_game, '') not in (
          'typing', 'trivia', 'memory', 'merge', 'snake',
          'mines', 'word')
     or (select count(*) from public.game_friends_ladders
         where organiser_id = v_me
           and status = 'open') >= 10 then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    select string_agg(substr(
      'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
      1 + floor(random() * 31)::integer, 1), '')
      into v_code from generate_series(1, 6);
    begin
      insert into public.game_friends_ladders (
        organiser_id, title, game, join_code)
      values (v_me, btrim(p_title), p_game, v_code)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 20 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.game_friends_ladder_members (
    ladder_id, user_id, status)
  values (v_id, v_me, 'accepted');
  perform public.bump_lifetime_stat(
    'game_friends_ladders_created');
  perform public.bump_daily_stat(
    'game_friends_ladders_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'joinCode', v_code);
end;
$$;
revoke all on function
  public.create_game_friends_ladder(text, text)
  from public, anon;
grant execute on function
  public.create_game_friends_ladder(text, text)
  to authenticated;

-- Invite by @username: organiser only, ladder open,
-- blocked excluded both ways against the organiser
-- and accepted members, capacity counts accepted plus
-- invited so the ladder can never overfill.
create or replace function
  public.invite_game_friends_ladder_member(
    p_ladder_id uuid, p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_l public.game_friends_ladders%rowtype;
  v_target uuid;
  v_existing text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_l from public.game_friends_ladders
    where id = p_ladder_id for update;
  if not found or v_l.organiser_id <> v_me
     or v_l.status <> 'open'
     or not public.games_friends_ladder_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  select id into v_target from public.user_profiles
    where lower(username) = lower(regexp_replace(
            btrim(coalesce(p_username, '')), '^@+', ''))
      and is_active = true and is_discoverable = true
      and nullif(btrim(username), '') is not null;
  if v_target is null or v_target = v_me
     or public.game_friends_ladder_blocked(
          v_l.id, v_target) then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_existing
    from public.game_friends_ladder_members
    where ladder_id = v_l.id and user_id = v_target;
  if v_existing in ('invited', 'accepted') then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*)
      from public.game_friends_ladder_members
      where ladder_id = v_l.id
        and status in ('invited', 'accepted')) >= 20 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.game_friends_ladder_members (
    ladder_id, user_id, status)
  values (v_l.id, v_target, 'invited')
  on conflict (ladder_id, user_id) do update
    set status = 'invited', updated_at = now();
  perform public.bump_lifetime_stat(
    'game_friends_ladder_invites');
  perform public.bump_daily_stat(
    'game_friends_ladder_invites');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.invite_game_friends_ladder_member(uuid, text)
  from public, anon;
grant execute on function
  public.invite_game_friends_ladder_member(uuid, text)
  to authenticated;

-- Join by code: signed-in, ladder open, blocked with
-- the organiser or an accepted member excluded, same
-- capacity rule. Someone the organiser removed cannot
-- rejoin by code; declining or leaving can.
create or replace function
  public.join_game_friends_ladder(p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_l public.game_friends_ladders%rowtype;
  v_existing text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_l from public.game_friends_ladders
    where join_code = upper(btrim(coalesce(p_code, '')))
    for update;
  if not found or v_l.status <> 'open'
     or not public.games_friends_ladder_enabled()
     or public.game_friends_ladder_blocked(v_l.id, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_existing
    from public.game_friends_ladder_members
    where ladder_id = v_l.id and user_id = v_me;
  if v_existing in ('invited', 'accepted', 'removed') then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*)
      from public.game_friends_ladder_members
      where ladder_id = v_l.id
        and status in ('invited', 'accepted')) >= 20 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.game_friends_ladder_members (
    ladder_id, user_id, status)
  values (v_l.id, v_me, 'accepted')
  on conflict (ladder_id, user_id) do update
    set status = 'accepted', updated_at = now();
  perform public.bump_lifetime_stat(
    'game_friends_ladder_joins');
  perform public.bump_daily_stat(
    'game_friends_ladder_joins');
  return jsonb_build_object('ok', true, 'id', v_l.id);
end;
$$;
revoke all on function
  public.join_game_friends_ladder(text)
  from public, anon;
grant execute on function
  public.join_game_friends_ladder(text)
  to authenticated;

-- Accept an invite, decline it, or leave as an
-- accepted member (not the organiser). Declining and
-- leaving work while the feature is off.
create or replace function
  public.respond_game_friends_ladder(
    p_ladder_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_l public.game_friends_ladders%rowtype;
  v_status text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_l from public.game_friends_ladders
    where id = p_ladder_id for update;
  if not found or v_l.status <> 'open' then
    return jsonb_build_object('ok', false);
  end if;
  select status into v_status
    from public.game_friends_ladder_members
    where ladder_id = v_l.id and user_id = v_me
    for update;
  if p_action = 'accept' then
    if v_status <> 'invited'
       or not public.games_friends_ladder_enabled()
       or public.game_friends_ladder_blocked(
            v_l.id, v_me) then
      return jsonb_build_object('ok', false);
    end if;
    update public.game_friends_ladder_members
      set status = 'accepted', updated_at = now()
      where ladder_id = v_l.id and user_id = v_me;
    perform public.bump_lifetime_stat(
      'game_friends_ladder_accepts');
    perform public.bump_daily_stat(
      'game_friends_ladder_accepts');
    return jsonb_build_object('ok', true,
      'status', 'accepted');
  elsif p_action in ('decline', 'leave') then
    if (p_action = 'decline' and v_status <> 'invited')
       or (p_action = 'leave'
           and (v_status <> 'accepted'
                or v_me = v_l.organiser_id)) then
      return jsonb_build_object('ok', false);
    end if;
    update public.game_friends_ladder_members
      set status = case p_action
            when 'decline' then 'declined' else 'left' end,
          updated_at = now()
      where ladder_id = v_l.id and user_id = v_me;
    perform public.bump_lifetime_stat(
      'game_friends_ladder_declines_leaves');
    perform public.bump_daily_stat(
      'game_friends_ladder_declines_leaves');
    return jsonb_build_object('ok', true,
      'status', case p_action
        when 'decline' then 'declined' else 'left' end);
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function
  public.respond_game_friends_ladder(uuid, text)
  from public, anon;
grant execute on function
  public.respond_game_friends_ladder(uuid, text)
  to authenticated;

-- Organiser actions: close the ladder (history stays
-- for members) or remove an invited/accepted member
-- (never the organiser). Both work while off.
create or replace function
  public.manage_game_friends_ladder(
    p_ladder_id uuid, p_action text,
    p_user_id uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_l public.game_friends_ladders%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_l from public.game_friends_ladders
    where id = p_ladder_id for update;
  if not found or v_l.organiser_id <> v_me
     or v_l.status <> 'open' then
    return jsonb_build_object('ok', false);
  end if;
  if p_action = 'close' then
    update public.game_friends_ladders
      set status = 'closed', closed_at = now(),
          updated_at = now()
      where id = v_l.id;
    perform public.bump_lifetime_stat(
      'game_friends_ladder_closes');
    perform public.bump_daily_stat(
      'game_friends_ladder_closes');
    return jsonb_build_object('ok', true,
      'status', 'closed');
  elsif p_action = 'remove' then
    if p_user_id is null or p_user_id = v_me then
      return jsonb_build_object('ok', false);
    end if;
    update public.game_friends_ladder_members
      set status = 'removed', updated_at = now()
      where ladder_id = v_l.id and user_id = p_user_id
        and status in ('invited', 'accepted');
    if not found then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat(
      'game_friends_ladder_removes');
    perform public.bump_daily_stat(
      'game_friends_ladder_removes');
    return jsonb_build_object('ok', true,
      'status', 'removed');
  end if;
  return jsonb_build_object('ok', false);
end;
$$;
revoke all on function
  public.manage_game_friends_ladder(uuid, text, uuid)
  from public, anon;
grant execute on function
  public.manage_game_friends_ladder(uuid, text, uuid)
  to authenticated;

-- Submit my own score from the seeded weekly run: I
-- must be an accepted member of an open ladder, the
-- game must be the ladder game, and the week must be
-- the current Monday-Sunday IST week. Only my best
-- score that week is kept; replaying can only improve
-- it.
create or replace function
  public.submit_game_friends_ladder_score(
    p_ladder_id uuid, p_game text,
    p_week_start date, p_score numeric)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_l public.game_friends_ladders%rowtype;
  v_week date := public.game_friends_ladder_week_start();
  v_best numeric;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_l from public.game_friends_ladders
    where id = p_ladder_id for update;
  if not found
     or not public.games_friends_ladder_enabled()
     or v_l.status <> 'open'
     or coalesce(p_game, '') <> v_l.game
     or p_week_start is distinct from v_week
     or p_score is null or p_score < 0
     or p_score > 100000000
     or not exists (select 1
       from public.game_friends_ladder_members m
       where m.ladder_id = v_l.id and m.user_id = v_me
         and m.status = 'accepted') then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.game_friends_ladder_scores (
    ladder_id, user_id, week_start, best_score)
  values (v_l.id, v_me, v_week, p_score)
  on conflict (ladder_id, user_id, week_start) do update
    set best_score = greatest(
          public.game_friends_ladder_scores.best_score,
          excluded.best_score),
        updated_at = now()
  returning best_score into v_best;
  perform public.bump_lifetime_stat(
    'game_friends_ladder_scores');
  perform public.bump_daily_stat(
    'game_friends_ladder_scores');
  return jsonb_build_object('ok', true,
    'weekStart', v_week, 'bestScore', v_best);
end;
$$;
revoke all on function
  public.submit_game_friends_ladder_score(
    uuid, text, date, numeric)
  from public, anon;
grant execute on function
  public.submit_game_friends_ladder_score(
    uuid, text, date, numeric)
  to authenticated;

create or replace function
  public.admin_game_friends_ladder_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laddersCreated', public.lifetime_stat(
      'game_friends_ladders_created'),
    'laddersCreatedToday', public.daily_stat(
      'game_friends_ladders_created'),
    'laddersOpenNow', (select count(*)
      from public.game_friends_ladders
      where status = 'open'),
    'laddersClosed', public.lifetime_stat(
      'game_friends_ladder_closes'),
    'ladderInvites', public.lifetime_stat(
      'game_friends_ladder_invites'),
    'ladderJoins', public.lifetime_stat(
      'game_friends_ladder_joins'),
    'ladderAccepts', public.lifetime_stat(
      'game_friends_ladder_accepts'),
    'ladderDeclinesLeaves', public.lifetime_stat(
      'game_friends_ladder_declines_leaves'),
    'ladderRemoves', public.lifetime_stat(
      'game_friends_ladder_removes'),
    'ladderScores', public.lifetime_stat(
      'game_friends_ladder_scores'),
    'ladderScoresToday', public.daily_stat(
      'game_friends_ladder_scores'),
    'ladderMembersNow', (select count(*)
      from public.game_friends_ladder_members
      where status = 'accepted'),
    'ladderInvitedNow', (select count(*)
      from public.game_friends_ladder_members
      where status = 'invited'));
end;
$$;
revoke all on function
  public.admin_game_friends_ladder_stats()
  from public, anon;
grant execute on function
  public.admin_game_friends_ladder_stats()
  to authenticated;

-- Count one meal token meal filter use; never which
-- meal was picked.
create or replace function
  public.record_mess_meal_token_meal_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.mess_meal_token_meal_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'mess_meal_token_meal_filter_uses');
  perform public.bump_daily_stat(
    'mess_meal_token_meal_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_mess_meal_token_meal_filter()
  from public, anon;
grant execute on function
  public.record_mess_meal_token_meal_filter()
  to authenticated;

create or replace function
  public.admin_mess_meal_token_meal_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'mealTokenMealFilterUses', public.lifetime_stat(
      'mess_meal_token_meal_filter_uses'),
    'mealTokenMealFilterUsesToday', public.daily_stat(
      'mess_meal_token_meal_filter_uses'));
end;
$$;
revoke all on function
  public.admin_mess_meal_token_meal_filter_stats()
  from public, anon;
grant execute on function
  public.admin_mess_meal_token_meal_filter_stats()
  to authenticated;
