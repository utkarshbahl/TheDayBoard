-- Home weekly goals planner (v590 BIG) + Profile
-- portfolio project reorder (v590 SMALL). Goals are
-- own-only Mon-Sun (IST): central kinds linked to
-- existing features auto-read the caller's own existing
-- data (study sessions, coding problem log, game events,
-- Jam history minutes, assignments done, flashcards
-- reviewed); custom goals, and kinds whose source
-- feature is off, use manual check-ins. Unfinished goals
-- with carry-over on roll into the next week at the
-- remaining amount. No public counts, leaderboards,
-- ratings or reminders; Admin sees counts only.
-- Reorder: plain Up/Down on own portfolio projects,
-- order persisted and shown to visitors in that order;
-- only a count of moves is recorded. Lifetime counters
-- only grow. Kinds/bounds mirror HOME.weeklyGoals;
-- reorder mirrors PEOPLE.portfolio.projectReorder.

insert into public.site_settings (key, value) values
  ('home_weekly_goals_enabled', 'true'),
  ('people_portfolio_project_reorder_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('home_weekly_goals_created', 0),
  ('home_weekly_goals_edited', 0),
  ('home_weekly_goals_checkins', 0),
  ('home_weekly_goals_carried', 0),
  ('home_weekly_goals_deleted', 0),
  ('people_portfolio_project_moves', 0)
on conflict (stat_key) do nothing;

create table if not exists public.home_weekly_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  week_start date not null
    check (extract(isodow from week_start) = 1),
  kind text not null check (kind in (
    'study', 'coding', 'games', 'jam', 'assignments',
    'flashcards', 'custom')),
  title text not null default ''
    check (char_length(title) <= 80),
  target int not null check (target between 1 and 100000),
  unit text not null check (char_length(trim(unit))
    between 1 and 24),
  manual_progress int not null default 0
    check (manual_progress between 0 and 1000000),
  carry_over boolean not null default false,
  carried_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists home_weekly_goals_user_week_idx
  on public.home_weekly_goals (user_id, week_start,
    created_at);

create or replace function
  public.home_weekly_goals_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'home_weekly_goals_enabled'
      and value = 'false');
$$;
revoke all on function public.home_weekly_goals_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_weekly_goal_week_start()
returns date language sql stable security definer
set search_path = '' as $$
  select date_trunc('week',
    (now() at time zone 'Asia/Kolkata')::date)::date;
$$;
revoke all on function
  public.home_weekly_goal_week_start()
  from public, anon, authenticated;

-- Own progress for one goal kind/week. Auto kinds read
-- only the caller's existing rows; custom, or a kind
-- whose source feature is off, falls back to the manual
-- check-in total and reports auto = false.
create or replace function
  public.home_weekly_goal_progress(
    p_user uuid, p_kind text, p_week_start date,
    p_manual int)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_end date := p_week_start + 6;
  v_off text[];
  v_value int;
begin
  select coalesce(array_agg(key), '{}') into v_off
    from public.site_settings where value = 'false';
  if p_kind = 'study'
      and not ('study_log_enabled' = any (v_off)) then
    select coalesce(sum(minutes), 0)::int into v_value
      from public.study_sessions
     where user_id = p_user
       and studied_on between p_week_start and v_end;
  elsif p_kind = 'coding'
      and not ('coding_problem_log_enabled' = any (v_off)) then
    select count(*)::int into v_value
      from public.coding_problem_log
     where user_id = p_user
       and solved_on between p_week_start and v_end;
  elsif p_kind = 'games' then
    select count(*)::int into v_value
      from public.game_events
     where user_id = p_user
       and (created_at at time zone 'Asia/Kolkata')::date
           between p_week_start and v_end;
  elsif p_kind = 'jam'
      and not ('jam_my_history_enabled' = any (v_off)) then
    select coalesce(floor(sum(duration_seconds) / 60),
        0)::int into v_value
      from public.jam_my_history
     where user_id = p_user
       and created_at >= (p_week_start::timestamp
             at time zone 'Asia/Kolkata')
       and created_at < ((p_week_start + 7)::timestamp
             at time zone 'Asia/Kolkata');
  elsif p_kind = 'assignments'
      and not ('assignments_enabled' = any (v_off)) then
    select count(*)::int into v_value
      from public.academics_assignments
     where user_id = p_user and status = 'done'
       and (updated_at at time zone 'Asia/Kolkata')::date
           between p_week_start and v_end;
  elsif p_kind = 'flashcards'
      and not ('flashcards_enabled' = any (v_off)) then
    select count(*)::int into v_value
      from public.revision_flashcards
     where user_id = p_user and studied_at is not null
       and (studied_at at time zone 'Asia/Kolkata')::date
           between p_week_start and v_end;
  else
    return jsonb_build_object(
      'progress', coalesce(p_manual, 0), 'auto', false);
  end if;
  return jsonb_build_object(
    'progress', coalesce(v_value, 0), 'auto', true);
end;
$$;
revoke all on function public.home_weekly_goal_progress(
  uuid, text, date, int) from public, anon, authenticated;

alter table public.home_weekly_goals
  enable row level security;
revoke all on public.home_weekly_goals
  from public, anon, authenticated;
grant select on public.home_weekly_goals to authenticated;
drop policy if exists "Weekly goals own only"
  on public.home_weekly_goals;
create policy "Weekly goals own only"
  on public.home_weekly_goals
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'home_weekly_goals') then
    alter publication supabase_realtime
      add table public.home_weekly_goals;
  end if;
end $$;

-- Own current week + recent history. Loading first rolls
-- last week's unfinished carry-over goals into this week
-- at the remaining amount (once, marked carried_to; a
-- same kind+title goal already set this week wins).
create or replace function public.my_home_weekly_goals()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.home_weekly_goal_week_start();
  v_goal record;
  v_prog int;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_weekly_goals_enabled() then
    return jsonb_build_object('enabled', false);
  end if;
  for v_goal in
    select * from public.home_weekly_goals
     where user_id = v_me and week_start = v_week - 7
       and carry_over and carried_to is null
     order by created_at, id
  loop
    v_prog := (public.home_weekly_goal_progress(
      v_me, v_goal.kind, v_goal.week_start,
      v_goal.manual_progress) ->> 'progress')::int;
    if v_prog < v_goal.target
        and not exists (
          select 1 from public.home_weekly_goals
           where user_id = v_me and week_start = v_week
             and kind = v_goal.kind
             and lower(title) = lower(v_goal.title))
        and (select count(*) from public.home_weekly_goals
              where user_id = v_me
                and week_start = v_week) < 12 then
      insert into public.home_weekly_goals
        (user_id, week_start, kind, title, target, unit,
         carry_over)
      values (v_me, v_week, v_goal.kind, v_goal.title,
        v_goal.target - v_prog, v_goal.unit, true);
      perform public.bump_lifetime_stat(
        'home_weekly_goals_carried');
      perform public.bump_daily_stat(
        'home_weekly_goals_carried');
    end if;
    update public.home_weekly_goals
       set carried_to = v_week, updated_at = now()
     where id = v_goal.id;
  end loop;
  return jsonb_build_object(
    'enabled', true,
    'weekStart', v_week,
    'weekEnd', v_week + 6,
    'goals', coalesce((
      select jsonb_agg(row order by row_created, row_id)
      from (
        select jsonb_build_object(
            'id', g.id, 'kind', g.kind,
            'title', g.title, 'target', g.target,
            'unit', g.unit, 'carryOver', g.carry_over,
            'weekStart', g.week_start,
            'progress', (p ->> 'progress')::int,
            'auto', (p ->> 'auto')::boolean,
            'done', (p ->> 'progress')::int >= g.target,
            'remaining', greatest(g.target
              - (p ->> 'progress')::int, 0)) as row,
          g.created_at as row_created, g.id as row_id
        from public.home_weekly_goals g
        cross join lateral (
          select public.home_weekly_goal_progress(
            v_me, g.kind, g.week_start,
            g.manual_progress) as p) x
        where g.user_id = v_me and g.week_start = v_week
      ) s), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(row order by row_week desc,
          row_created, row_id)
      from (
        select jsonb_build_object(
            'id', g.id, 'kind', g.kind,
            'title', g.title, 'target', g.target,
            'unit', g.unit, 'carryOver', g.carry_over,
            'weekStart', g.week_start,
            'progress', (p ->> 'progress')::int,
            'auto', (p ->> 'auto')::boolean,
            'done', (p ->> 'progress')::int >= g.target,
            'remaining', greatest(g.target
              - (p ->> 'progress')::int, 0)) as row,
          g.week_start as row_week,
          g.created_at as row_created, g.id as row_id
        from public.home_weekly_goals g
        cross join lateral (
          select public.home_weekly_goal_progress(
            v_me, g.kind, g.week_start,
            g.manual_progress) as p) x
        where g.user_id = v_me
          and g.week_start < v_week
          and g.week_start >= v_week - 56
      ) s), '[]'::jsonb));
end;
$$;
revoke all on function public.my_home_weekly_goals()
  from public, anon;
grant execute on function public.my_home_weekly_goals()
  to authenticated;

-- Create/edit an own goal for the current week only.
-- Kind bounds and canonical units mirror the central
-- config; custom needs its own title and unit.
create or replace function
  public.save_my_home_weekly_goal(
    p_id uuid, p_kind text, p_title text,
    p_target int, p_unit text, p_carry_over boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.home_weekly_goal_week_start();
  v_title text := trim(coalesce(p_title, ''));
  v_unit text := trim(coalesce(p_unit, ''));
  v_min int; v_max int; v_canonical text;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_weekly_goals_enabled() then
    raise exception 'Weekly goals are currently turned off';
  end if;
  select b.min_target, b.max_target, b.unit
    into v_min, v_max, v_canonical
  from (values
    ('study', 10, 10080, 'minutes'),
    ('coding', 1, 500, 'problems'),
    ('games', 1, 500, 'plays'),
    ('jam', 10, 10080, 'minutes'),
    ('assignments', 1, 100, 'assignments'),
    ('flashcards', 1, 2000, 'cards')
  ) as b(kind, min_target, max_target, unit)
  where b.kind = p_kind;
  if p_kind = 'custom' then
    v_min := 1; v_max := 100000;
    if char_length(v_title) not between 1 and 80
        or char_length(v_unit) not between 1 and 24 then
      raise exception
        'Give your goal a title and a unit';
    end if;
  elsif v_min is null then
    raise exception 'Pick a goal kind';
  elsif v_canonical is not null then
    v_unit := v_canonical;
    if char_length(v_title) > 80 then
      raise exception 'Goal title is too long';
    end if;
  end if;
  if p_target is null
      or p_target not between v_min and v_max then
    raise exception 'Target is outside the allowed range';
  end if;
  if p_id is null then
    if (select count(*) from public.home_weekly_goals
         where user_id = v_me
           and week_start = v_week) >= 12 then
      raise exception 'Weekly goal limit reached';
    end if;
    insert into public.home_weekly_goals
      (user_id, week_start, kind, title, target, unit,
       carry_over)
    values (v_me, v_week, p_kind, v_title, p_target,
      v_unit, coalesce(p_carry_over, false));
    perform public.bump_lifetime_stat(
      'home_weekly_goals_created');
    perform public.bump_daily_stat(
      'home_weekly_goals_created');
  else
    update public.home_weekly_goals
       set kind = p_kind, title = v_title,
           target = p_target, unit = v_unit,
           carry_over = coalesce(p_carry_over, false),
           updated_at = now()
     where id = p_id and user_id = v_me
       and week_start = v_week;
    if not found then
      raise exception 'Goal not found for this week';
    end if;
    perform public.bump_lifetime_stat(
      'home_weekly_goals_edited');
    perform public.bump_daily_stat(
      'home_weekly_goals_edited');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_my_home_weekly_goal(
  uuid, text, text, int, text, boolean) from public, anon;
grant execute on function public.save_my_home_weekly_goal(
  uuid, text, text, int, text, boolean) to authenticated;

-- Manual check-in: own current-week goal whose progress
-- is not auto-read (custom, or its source feature off).
create or replace function
  public.check_in_my_home_weekly_goal(
    p_id uuid, p_amount int)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_week date := public.home_weekly_goal_week_start();
  v_goal public.home_weekly_goals%rowtype;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.home_weekly_goals_enabled() then
    raise exception 'Weekly goals are currently turned off';
  end if;
  if p_amount is null
      or p_amount not between 1 and 10000 then
    raise exception 'Check-in amount is outside the range';
  end if;
  select * into v_goal from public.home_weekly_goals
   where id = p_id and user_id = v_me
     and week_start = v_week
   for update;
  if not found then
    raise exception 'Goal not found for this week';
  end if;
  if (public.home_weekly_goal_progress(
        v_me, v_goal.kind, v_goal.week_start,
        v_goal.manual_progress) ->> 'auto')::boolean then
    raise exception
      'This goal updates itself from your activity';
  end if;
  update public.home_weekly_goals
     set manual_progress = least(
           manual_progress + p_amount, 1000000),
         updated_at = now()
   where id = p_id;
  perform public.bump_lifetime_stat(
    'home_weekly_goals_checkins');
  perform public.bump_daily_stat(
    'home_weekly_goals_checkins');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.check_in_my_home_weekly_goal(uuid, int)
  from public, anon;
grant execute on function
  public.check_in_my_home_weekly_goal(uuid, int)
  to authenticated;

-- Delete an own goal (any week); stays available while
-- the feature is off, like portfolio entry deletes.
create or replace function
  public.delete_my_home_weekly_goal(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.home_weekly_goals
   where id = p_id and user_id = v_me;
  if not found then raise exception 'Goal not found'; end if;
  perform public.bump_lifetime_stat(
    'home_weekly_goals_deleted');
  perform public.bump_daily_stat(
    'home_weekly_goals_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_my_home_weekly_goal(uuid)
  from public, anon;
grant execute on function
  public.delete_my_home_weekly_goal(uuid)
  to authenticated;

create or replace function
  public.admin_home_weekly_goals_stats()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare
  v_week date := public.home_weekly_goal_week_start();
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeWeeklyGoalsNow', (select count(*)
      from public.home_weekly_goals),
    'homeWeeklyGoalsThisWeek', (select count(*)
      from public.home_weekly_goals
      where week_start = v_week),
    'homeWeeklyGoalsCreated', public.lifetime_stat(
      'home_weekly_goals_created'),
    'homeWeeklyGoalsCreatedToday', public.daily_stat(
      'home_weekly_goals_created'),
    'homeWeeklyGoalsEdited', public.lifetime_stat(
      'home_weekly_goals_edited'),
    'homeWeeklyGoalsCheckins', public.lifetime_stat(
      'home_weekly_goals_checkins'),
    'homeWeeklyGoalsCheckinsToday', public.daily_stat(
      'home_weekly_goals_checkins'),
    'homeWeeklyGoalsCarried', public.lifetime_stat(
      'home_weekly_goals_carried'),
    'homeWeeklyGoalsDeleted', public.lifetime_stat(
      'home_weekly_goals_deleted'));
end;
$$;
revoke all on function
  public.admin_home_weekly_goals_stats()
  from public, anon;
grant execute on function
  public.admin_home_weekly_goals_stats()
  to authenticated;

-- Portfolio project reorder (v590 SMALL).
alter table public.profile_portfolio_projects
  add column if not exists sort_order int not null
  default 0;
-- Backfill only owners whose order is not distinct yet
-- (the pre-reorder all-zero state), oldest first.
update public.profile_portfolio_projects pr
   set sort_order = ranked.rn - 1
  from (
    select id, row_number() over (
        partition by user_id
        order by created_at, id) as rn
      from public.profile_portfolio_projects
     where user_id in (
       select user_id
         from public.profile_portfolio_projects
        group by user_id
       having count(distinct sort_order) < count(*))
  ) ranked
 where pr.id = ranked.id;
create index if not exists
  profile_portfolio_projects_order_idx
  on public.profile_portfolio_projects
    (user_id, sort_order, created_at);

create or replace function
  public.people_portfolio_project_reorder_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_portfolio_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_portfolio_project_reorder_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_portfolio_project_reorder_enabled()
  from public, anon, authenticated;

-- Portfolio payload: projects now in the owner's saved
-- order, plus whether reorder controls may show.
create or replace function
  public.people_portfolio(p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''));
  v_owner uuid;
  v_own boolean;
  v_enabled boolean := public.people_portfolio_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_owner from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if v_owner is null then
    return jsonb_build_object('enabled', v_enabled,
      'found', false, 'portfolio', null);
  end if;
  v_own := v_owner = v_me;
  if not v_own
      and not public.people_portfolio_visible(v_owner) then
    return jsonb_build_object('enabled', v_enabled,
      'found', true, 'isOwn', false, 'portfolio', null);
  end if;
  return jsonb_build_object(
    'enabled', v_enabled, 'found', true, 'isOwn', v_own,
    'projectReorderEnabled',
      public.people_portfolio_project_reorder_enabled(),
    'portfolio', jsonb_build_object(
      'headline', coalesce((select pf.headline
        from public.profile_portfolios pf
        where pf.user_id = v_owner), ''),
      'about', coalesce((select pf.about
        from public.profile_portfolios pf
        where pf.user_id = v_owner), ''),
      'visible', coalesce((select pf.visible
        from public.profile_portfolios pf
        where pf.user_id = v_owner), false),
      'skills', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', s.id, 'category', s.category,
            'tag', s.tag)
          order by s.created_at, s.id)
        from public.profile_portfolio_skills s
        where s.user_id = v_owner), '[]'::jsonb),
      'projects', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', pr.id, 'title', pr.title,
            'description', pr.description,
            'link', pr.link, 'role', pr.role,
            'sortOrder', pr.sort_order)
          order by pr.sort_order, pr.created_at, pr.id)
        from public.profile_portfolio_projects pr
        where pr.user_id = v_owner), '[]'::jsonb),
      'clubs', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id, 'clubSlug', c.club_slug,
            'role', c.role)
          order by c.created_at, c.id)
        from public.profile_portfolio_clubs c
        where c.user_id = v_owner), '[]'::jsonb)));
end;
$$;
revoke all on function public.people_portfolio(text)
  from public, anon;
grant execute on function public.people_portfolio(text)
  to authenticated;

-- New projects join the end of the owner's order.
create or replace function public.save_my_portfolio_project(
  p_id uuid, p_title text, p_description text,
  p_link text, p_role text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_link text := trim(coalesce(p_link, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_enabled() then
    raise exception 'Portfolios are currently turned off';
  end if;
  if char_length(v_title) not between 1 and 90
      or char_length(trim(coalesce(p_description, ''))) > 400
      or char_length(trim(coalesce(p_role, ''))) > 60 then
    raise exception 'Project title, description or role is too long';
  end if;
  if v_link <> ''
      and (char_length(v_link) > 300
        or v_link !~* '^https?://[^[:space:]]+$') then
    raise exception 'Project links must start with http:// or https://';
  end if;
  if p_id is null then
    if (select count(*)
        from public.profile_portfolio_projects
        where user_id = v_me) >= 20 then
      raise exception 'Project limit reached';
    end if;
    insert into public.profile_portfolio_projects
      (user_id, title, description, link, role, sort_order)
    values (v_me, v_title,
      trim(coalesce(p_description, '')), v_link,
      trim(coalesce(p_role, '')),
      coalesce((select max(sort_order) + 1
        from public.profile_portfolio_projects
        where user_id = v_me), 0));
    perform public.bump_lifetime_stat(
      'people_portfolio_projects_added');
    perform public.bump_daily_stat(
      'people_portfolio_projects_added');
  else
    update public.profile_portfolio_projects
       set title = v_title,
           description = trim(coalesce(p_description, '')),
           link = v_link,
           role = trim(coalesce(p_role, '')),
           updated_at = now()
     where id = p_id and user_id = v_me;
    if not found then
      raise exception 'Project not found';
    end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_my_portfolio_project(
  uuid, text, text, text, text) from public, anon;
grant execute on function public.save_my_portfolio_project(
  uuid, text, text, text, text) to authenticated;

-- Move one own project up/down one place. Order is
-- normalised first, then swapped with the neighbour;
-- at an edge nothing moves and nothing is counted.
create or replace function
  public.move_my_portfolio_project(
    p_id uuid, p_direction text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_ids uuid[];
  v_pos int;
  v_swap int;
  v_tmp uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_project_reorder_enabled()
  then
    raise exception 'Project reorder is currently turned off';
  end if;
  if p_direction not in ('up', 'down') then
    raise exception 'Pick up or down';
  end if;
  perform 1 from public.profile_portfolio_projects
   where user_id = v_me for update;
  select array_agg(id order by sort_order, created_at, id)
    into v_ids
    from public.profile_portfolio_projects
   where user_id = v_me;
  v_pos := array_position(v_ids, p_id);
  if v_pos is null then
    raise exception 'Project not found';
  end if;
  v_swap := v_pos + case when p_direction = 'up'
    then -1 else 1 end;
  if v_swap < 1 or v_swap > coalesce(array_length(v_ids, 1), 0)
  then
    return jsonb_build_object('ok', true, 'moved', false);
  end if;
  v_tmp := v_ids[v_pos];
  v_ids[v_pos] := v_ids[v_swap];
  v_ids[v_swap] := v_tmp;
  update public.profile_portfolio_projects pr
     set sort_order = ranked.ord - 1,
         updated_at = now()
    from unnest(v_ids) with ordinality as ranked(id, ord)
   where pr.id = ranked.id and pr.user_id = v_me;
  perform public.bump_lifetime_stat(
    'people_portfolio_project_moves');
  perform public.bump_daily_stat(
    'people_portfolio_project_moves');
  return jsonb_build_object('ok', true, 'moved', true);
end;
$$;
revoke all on function
  public.move_my_portfolio_project(uuid, text)
  from public, anon;
grant execute on function
  public.move_my_portfolio_project(uuid, text)
  to authenticated;

create or replace function
  public.admin_portfolio_project_reorder_stats()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'portfolioProjectMoves', public.lifetime_stat(
      'people_portfolio_project_moves'),
    'portfolioProjectMovesToday', public.daily_stat(
      'people_portfolio_project_moves'));
end;
$$;
revoke all on function
  public.admin_portfolio_project_reorder_stats()
  from public, anon;
grant execute on function
  public.admin_portfolio_project_reorder_stats()
  to authenticated;
