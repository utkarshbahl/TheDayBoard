-- Placements group prep circle (v551 BIG) + Clubs copy
-- event crew (v551 SMALL). A prep circle per company/topic:
-- create, join by code, members by @username, a shared
-- checklist/questions list (assigned by @username, ticked
-- done) and notes. Member-only reads (RLS), RPC-only
-- writes, no alerts; Admin sees counts only, no public
-- counts. Copying a crew is clipboard-only on the device;
-- the server records counts from the real crew after a
-- membership check, never the text. Lifetime counters only
-- ever grow. Labels/limits mirror PLACEMENTS.prepCircle
-- and CLUBS.eventCrew.copy in config.js.

insert into public.site_settings (key, value) values
  ('placements_prep_circle_enabled', 'true'),
  ('clubs_event_crew_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('placement_prep_circle_views', 0),
  ('placement_prep_circles_created', 0),
  ('placement_prep_circle_joins', 0),
  ('placement_prep_circle_items_added', 0),
  ('placement_prep_circle_notes', 0),
  ('clubs_event_crew_copies', 0),
  ('clubs_event_crew_copy_members', 0),
  ('clubs_event_crew_copy_tasks', 0),
  ('clubs_event_crew_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_prep_circles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  company text not null
    check (char_length(company) between 1 and 80),
  topic text not null check (char_length(topic) between 1 and 80),
  target_date date,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.placement_prep_circle_members (
  circle_id uuid not null
    references public.placement_prep_circles (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);
create index if not exists placement_prep_circle_members_user_idx
  on public.placement_prep_circle_members (user_id, circle_id);
create table if not exists public.placement_prep_circle_items (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null
    references public.placement_prep_circles (id)
    on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  assignee_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('Checklist', 'Question')),
  title text not null check (char_length(title) between 1 and 160),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists placement_prep_circle_items_circle_idx
  on public.placement_prep_circle_items (circle_id, created_at);
create table if not exists public.placement_prep_circle_notes (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null
    references public.placement_prep_circles (id)
    on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists placement_prep_circle_notes_circle_idx
  on public.placement_prep_circle_notes (circle_id, created_at);

create or replace function public.placements_prep_circle_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'placements_prep_circle_enabled'
      and value = 'false');
$$;
revoke all on function public.placements_prep_circle_enabled()
  from public, anon, authenticated;

create or replace function public.is_placement_prep_circle_member(
  p_circle uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.placement_prep_circle_members
    where circle_id = p_circle and user_id = p_user);
$$;
revoke all on function
  public.is_placement_prep_circle_member(uuid, uuid)
  from public, anon, authenticated;

-- Open = not closed and the target date (if set, IST) has
-- not passed.
create or replace function public.placement_prep_circle_open(
  p_circle uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.placement_prep_circles t
    where t.id = p_circle and t.closed_at is null
      and (t.target_date is null
        or ((t.target_date + time '23:59')
            at time zone 'Asia/Kolkata') >= now()));
$$;
revoke all on function public.placement_prep_circle_open(uuid)
  from public, anon, authenticated;

alter table public.placement_prep_circles
  enable row level security;
alter table public.placement_prep_circle_members
  enable row level security;
alter table public.placement_prep_circle_items
  enable row level security;
alter table public.placement_prep_circle_notes
  enable row level security;
revoke all on public.placement_prep_circles
  from public, anon, authenticated;
revoke all on public.placement_prep_circle_members
  from public, anon, authenticated;
revoke all on public.placement_prep_circle_items
  from public, anon, authenticated;
revoke all on public.placement_prep_circle_notes
  from public, anon, authenticated;
grant select on public.placement_prep_circles to authenticated;
grant select on public.placement_prep_circle_members
  to authenticated;
grant select on public.placement_prep_circle_items
  to authenticated;
grant select on public.placement_prep_circle_notes
  to authenticated;
drop policy if exists "Prep circle members only"
  on public.placement_prep_circles;
create policy "Prep circle members only"
  on public.placement_prep_circles for select to authenticated
  using (public.is_placement_prep_circle_member(
    id, (select auth.uid())));
drop policy if exists "Prep circle members only"
  on public.placement_prep_circle_members;
create policy "Prep circle members only"
  on public.placement_prep_circle_members
  for select to authenticated
  using (public.is_placement_prep_circle_member(
    circle_id, (select auth.uid())));
drop policy if exists "Prep circle members only"
  on public.placement_prep_circle_items;
create policy "Prep circle members only"
  on public.placement_prep_circle_items
  for select to authenticated
  using (public.is_placement_prep_circle_member(
    circle_id, (select auth.uid())));
drop policy if exists "Prep circle members only"
  on public.placement_prep_circle_notes;
create policy "Prep circle members only"
  on public.placement_prep_circle_notes
  for select to authenticated
  using (public.is_placement_prep_circle_member(
    circle_id, (select auth.uid())));

create or replace function public.my_placement_prep_circles(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('enabled', false,
      'circles', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'placement_prep_circle_views');
    perform public.bump_daily_stat('placement_prep_circle_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'circles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'company', t.company,
        'topic', t.topic, 'targetDate', t.target_date,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.closed_at is not null then 'closed'
          when public.placement_prep_circle_open(t.id)
            then 'open'
          else 'past' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.placement_prep_circle_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.circle_id = t.id), '[]'::jsonb),
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', k.id, 'kind', k.kind, 'title', k.title,
            'done', k.done, 'isMine', k.created_by = v_me,
            'assigneeUsername', p.username)
            order by k.done, k.created_at)
          from public.placement_prep_circle_items k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.circle_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.placement_prep_circle_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.circle_id = t.id), '[]'::jsonb))
        order by t.target_date nulls last, t.created_at)
      from public.placement_prep_circles t
      where public.is_placement_prep_circle_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_prep_circles(boolean)
  from public, anon;
grant execute on function public.my_placement_prep_circles(boolean)
  to authenticated;

create or replace function public.create_placement_prep_circle(
  p_company text, p_topic text,
  p_target_date date default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_company text := trim(coalesce(p_company, ''));
  v_topic text := trim(coalesce(p_topic, ''));
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_company) not between 1 and 80
     or char_length(v_topic) not between 1 and 80
     or (p_target_date is not null
         and (p_target_date < v_today
              or p_target_date > v_today + 366)) then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.placement_prep_circles
        (code, created_by, company, topic, target_date)
      values (v_code, v_me, v_company, v_topic, p_target_date)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.placement_prep_circle_members
    (circle_id, user_id) values (v_id, v_me);
  perform public.bump_lifetime_stat(
    'placement_prep_circles_created');
  perform public.bump_daily_stat('placement_prep_circles_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_placement_prep_circle(
  text, text, date) from public, anon;
grant execute on function public.create_placement_prep_circle(
  text, text, date) to authenticated;

create or replace function public.join_placement_prep_circle(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_circle public.placement_prep_circles%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_circle from public.placement_prep_circles t
   where t.code = upper(trim(coalesce(p_code, '')))
     and public.placement_prep_circle_open(t.id);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_placement_prep_circle_member(v_circle.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.placement_prep_circle_members m
   where m.circle_id = v_circle.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.placement_prep_circle_members
    (circle_id, user_id) values (v_circle.id, v_me)
  on conflict (circle_id, user_id) do nothing;
  perform public.bump_lifetime_stat('placement_prep_circle_joins');
  perform public.bump_daily_stat('placement_prep_circle_joins');
  return jsonb_build_object('ok', true, 'id', v_circle.id);
end;
$$;
revoke all on function public.join_placement_prep_circle(text)
  from public, anon;
grant execute on function public.join_placement_prep_circle(text)
  to authenticated;

-- Add a checklist/question item, optionally assigned to a
-- circle member by @username (non-members rejected).
create or replace function public.add_placement_prep_circle_item(
  p_circle uuid, p_title text, p_kind text,
  p_assignee text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_assignee uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 160
     or p_kind not in ('Checklist', 'Question')
     or not public.is_placement_prep_circle_member(p_circle, v_me)
     or not public.placement_prep_circle_open(p_circle) then
    return jsonb_build_object('ok', false);
  end if;
  if nullif(trim(coalesce(p_assignee, '')), '') is not null then
    select m.user_id into v_assignee
      from public.placement_prep_circle_members m
      join public.user_profiles p on p.id = m.user_id
     where m.circle_id = p_circle
       and lower(p.username) = lower(trim(
         replace(p_assignee, '@', '')));
    if v_assignee is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  insert into public.placement_prep_circle_items
    (circle_id, created_by, assignee_id, kind, title)
  values (p_circle, v_me, v_assignee, p_kind, v_title)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'placement_prep_circle_items_added');
  perform public.bump_daily_stat(
    'placement_prep_circle_items_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_placement_prep_circle_item(uuid, text, text, text)
  from public, anon;
grant execute on function
  public.add_placement_prep_circle_item(uuid, text, text, text)
  to authenticated;

-- Any circle member can tick an item done/undone.
create or replace function
  public.set_placement_prep_circle_item_done(
  p_item uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.placement_prep_circle_items k
     set done = coalesce(p_done, false)
   where k.id = p_item
     and public.is_placement_prep_circle_member(k.circle_id, v_me)
     and public.placement_prep_circle_open(k.circle_id);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_placement_prep_circle_item_done(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_placement_prep_circle_item_done(uuid, boolean)
  to authenticated;

-- Deleting an item you added (or any item, for the circle
-- creator) always works.
create or replace function
  public.delete_placement_prep_circle_item(p_item uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.placement_prep_circle_items k
   where k.id = p_item
     and (k.created_by = v_me or exists (
       select 1 from public.placement_prep_circles t
        where t.id = k.circle_id and t.created_by = v_me));
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_placement_prep_circle_item(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_prep_circle_item(uuid) to authenticated;

-- Leaving always works; the creator closes instead so the
-- circle stays on everyone's list as closed/past.
create or replace function public.leave_placement_prep_circle(
  p_circle uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.placement_prep_circles t where t.id = p_circle;
  if v_creator is null
     or not public.is_placement_prep_circle_member(p_circle, v_me)
  then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.placement_prep_circles t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_circle;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.placement_prep_circle_members m
   where m.circle_id = p_circle and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_placement_prep_circle(uuid)
  from public, anon;
grant execute on function public.leave_placement_prep_circle(uuid)
  to authenticated;

create or replace function public.add_placement_prep_circle_note(
  p_circle uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.placements_prep_circle_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_placement_prep_circle_member(p_circle, v_me)
     or exists (select 1 from public.placement_prep_circles t
        where t.id = p_circle and t.closed_at is not null) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.placement_prep_circle_notes
    (circle_id, user_id, body)
  values (p_circle, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('placement_prep_circle_notes');
  perform public.bump_daily_stat('placement_prep_circle_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_placement_prep_circle_note(uuid, text)
  from public, anon;
grant execute on function
  public.add_placement_prep_circle_note(uuid, text)
  to authenticated;

-- Deleting your own note always works.
create or replace function
  public.delete_placement_prep_circle_note(p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.placement_prep_circle_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_placement_prep_circle_note(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_prep_circle_note(uuid) to authenticated;

create or replace function public.admin_placement_prep_circle_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'prepCircleViews',
      public.lifetime_stat('placement_prep_circle_views'),
    'prepCircleViewsToday',
      public.daily_stat('placement_prep_circle_views'),
    'prepCirclesCreated',
      public.lifetime_stat('placement_prep_circles_created'),
    'prepCirclesCreatedToday',
      public.daily_stat('placement_prep_circles_created'),
    'prepCirclesOpenNow', (select count(*)
      from public.placement_prep_circles t
      where public.placement_prep_circle_open(t.id)),
    'prepCircleMembersNow', (select count(*)
      from public.placement_prep_circle_members),
    'prepCircleJoins',
      public.lifetime_stat('placement_prep_circle_joins'),
    'prepCircleJoinsToday',
      public.daily_stat('placement_prep_circle_joins'),
    'prepCircleItemsNow', (select count(*)
      from public.placement_prep_circle_items),
    'prepCircleItemsDoneNow', (select count(*)
      from public.placement_prep_circle_items where done),
    'prepCircleItemsAdded',
      public.lifetime_stat('placement_prep_circle_items_added'),
    'prepCircleQuestionsNow', (select count(*)
      from public.placement_prep_circle_items
      where kind = 'Question'),
    'prepCircleNotesNow', (select count(*)
      from public.placement_prep_circle_notes),
    'prepCircleNotesAdded',
      public.lifetime_stat('placement_prep_circle_notes'));
end;
$$;
revoke all on function public.admin_placement_prep_circle_stats()
  from public, anon;
grant execute on function public.admin_placement_prep_circle_stats()
  to authenticated;

-- Copy event crew: member-checked, count-only, members/
-- tasks/notes counted from the real crew. Needs the event
-- crew on.
create or replace function public.clubs_event_crew_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_event_crew_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'clubs_event_crew_copy_enabled'
        and value = 'false');
$$;
revoke all on function public.clubs_event_crew_copy_enabled()
  from public, anon, authenticated;

create or replace function public.record_club_event_crew_copy(
  p_crew uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_tasks integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.clubs_event_crew_copy_enabled()
     or not public.is_club_event_crew_member(p_crew, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.club_event_crew_members m
   where m.crew_id = p_crew;
  select count(*) into v_tasks
    from public.club_event_crew_tasks k
   where k.crew_id = p_crew;
  select count(*) into v_notes
    from public.club_event_crew_notes n
   where n.crew_id = p_crew;
  perform public.bump_lifetime_stat('clubs_event_crew_copies');
  perform public.bump_daily_stat('clubs_event_crew_copies');
  perform public.bump_lifetime_stat(
    'clubs_event_crew_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'clubs_event_crew_copy_tasks', v_tasks);
  perform public.bump_lifetime_stat(
    'clubs_event_crew_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'tasks', v_tasks, 'notes', v_notes);
end;
$$;
revoke all on function public.record_club_event_crew_copy(uuid)
  from public, anon;
grant execute on function public.record_club_event_crew_copy(uuid)
  to authenticated;

create or replace function public.admin_clubs_event_crew_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'eventCrewCopies',
      public.lifetime_stat('clubs_event_crew_copies'),
    'eventCrewCopiesToday',
      public.daily_stat('clubs_event_crew_copies'),
    'eventCrewCopyMembers',
      public.lifetime_stat('clubs_event_crew_copy_members'),
    'eventCrewCopyTasks',
      public.lifetime_stat('clubs_event_crew_copy_tasks'),
    'eventCrewCopyNotes',
      public.lifetime_stat('clubs_event_crew_copy_notes'));
end;
$$;
revoke all on function public.admin_clubs_event_crew_copy_stats()
  from public, anon;
grant execute on function public.admin_clubs_event_crew_copy_stats()
  to authenticated;

-- Same crew read as v550, plus whether copying is on so
-- the button stays honest if Admin toggles mid-session.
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
      'copyEnabled', false, 'crews', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('clubs_event_crew_views');
    perform public.bump_daily_stat('clubs_event_crew_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.clubs_event_crew_copy_enabled(),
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


notify pgrst, 'reload schema';
