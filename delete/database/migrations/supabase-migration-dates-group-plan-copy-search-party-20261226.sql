-- Dates group plan (v553 BIG) + Lost & Found copy search
-- party (v553 SMALL). A group plan for an exam/event date:
-- create manually or linked to an official academic date or
-- your own personal planner date, join by code, members by
-- @username, a prep checklist (assigned by @username,
-- ticked done), notes and a countdown. Member-only reads
-- (RLS), RPC-only writes, no reminders/alerts; Admin sees
-- counts only, no public counts. Copying a search party is
-- clipboard-only; the server records counts from the real
-- party after a membership check, never the text. Lifetime
-- counters only ever grow. Labels/limits mirror
-- DATES.groupPlan and LOST_FOUND.searchParty.copy.

insert into public.site_settings (key, value) values
  ('dates_group_plan_enabled', 'true'),
  ('lost_found_search_party_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('dates_group_plan_views', 0),
  ('dates_group_plans_created', 0),
  ('dates_group_plan_joins', 0),
  ('dates_group_plan_items_added', 0),
  ('dates_group_plan_notes', 0),
  ('lost_found_search_party_copies', 0),
  ('lost_found_search_party_copy_members', 0),
  ('lost_found_search_party_copy_places', 0),
  ('lost_found_search_party_copy_notes', 0)
on conflict (stat_key) do nothing;

create table if not exists public.dates_group_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (char_length(code) between 4 and 12),
  created_by uuid not null references auth.users (id)
    on delete cascade,
  title text not null check (char_length(title) between 1 and 90),
  plan_date date not null,
  source_kind text not null default 'manual'
    check (source_kind in ('manual', 'official', 'personal')),
  source_ref uuid,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.dates_group_plan_members (
  plan_id uuid not null
    references public.dates_group_plans (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (plan_id, user_id)
);
create index if not exists dates_group_plan_members_user_idx
  on public.dates_group_plan_members (user_id, plan_id);
create table if not exists public.dates_group_plan_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null
    references public.dates_group_plans (id) on delete cascade,
  created_by uuid not null references auth.users (id)
    on delete cascade,
  assignee_id uuid references auth.users (id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists dates_group_plan_items_plan_idx
  on public.dates_group_plan_items (plan_id, created_at);
create table if not exists public.dates_group_plan_notes (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null
    references public.dates_group_plans (id) on delete cascade,
  user_id uuid not null references auth.users (id)
    on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists dates_group_plan_notes_plan_idx
  on public.dates_group_plan_notes (plan_id, created_at);

create or replace function public.dates_group_plan_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_group_plan_enabled' and value = 'false');
$$;
revoke all on function public.dates_group_plan_enabled()
  from public, anon, authenticated;

create or replace function public.is_dates_group_plan_member(
  p_plan uuid, p_user uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1
    from public.dates_group_plan_members
    where plan_id = p_plan and user_id = p_user);
$$;
revoke all on function
  public.is_dates_group_plan_member(uuid, uuid)
  from public, anon, authenticated;

-- Open = not closed and the date has not passed (IST).
create or replace function public.dates_group_plan_open(
  p_plan uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.dates_group_plans t
    where t.id = p_plan and t.closed_at is null
      and t.plan_date >= (now() at time zone 'Asia/Kolkata')::date);
$$;
revoke all on function public.dates_group_plan_open(uuid)
  from public, anon, authenticated;

alter table public.dates_group_plans enable row level security;
alter table public.dates_group_plan_members
  enable row level security;
alter table public.dates_group_plan_items
  enable row level security;
alter table public.dates_group_plan_notes
  enable row level security;
revoke all on public.dates_group_plans
  from public, anon, authenticated;
revoke all on public.dates_group_plan_members
  from public, anon, authenticated;
revoke all on public.dates_group_plan_items
  from public, anon, authenticated;
revoke all on public.dates_group_plan_notes
  from public, anon, authenticated;
grant select on public.dates_group_plans to authenticated;
grant select on public.dates_group_plan_members to authenticated;
grant select on public.dates_group_plan_items to authenticated;
grant select on public.dates_group_plan_notes to authenticated;
drop policy if exists "Group plan members only"
  on public.dates_group_plans;
create policy "Group plan members only"
  on public.dates_group_plans for select to authenticated
  using (public.is_dates_group_plan_member(
    id, (select auth.uid())));
drop policy if exists "Group plan members only"
  on public.dates_group_plan_members;
create policy "Group plan members only"
  on public.dates_group_plan_members for select to authenticated
  using (public.is_dates_group_plan_member(
    plan_id, (select auth.uid())));
drop policy if exists "Group plan members only"
  on public.dates_group_plan_items;
create policy "Group plan members only"
  on public.dates_group_plan_items for select to authenticated
  using (public.is_dates_group_plan_member(
    plan_id, (select auth.uid())));
drop policy if exists "Group plan members only"
  on public.dates_group_plan_notes;
create policy "Group plan members only"
  on public.dates_group_plan_notes for select to authenticated
  using (public.is_dates_group_plan_member(
    plan_id, (select auth.uid())));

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
      'plans', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat('dates_group_plan_views');
    perform public.bump_daily_stat('dates_group_plan_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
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

-- Create manually (title + date) or linked: official pulls
-- title/date from the academic date, personal pulls them
-- from your own planner date (someone else's is rejected).
create or replace function public.create_dates_group_plan(
  p_title text default null, p_date date default null,
  p_source_kind text default 'manual', p_source_ref uuid default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_date date := p_date;
  v_kind text := coalesce(nullif(trim(coalesce(
    p_source_kind, '')), ''), 'manual');
  v_code text;
  v_id uuid;
  v_try integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if v_kind = 'official' then
    select a.title, a.starts_on into v_title, v_date
      from public.academic_dates a where a.id = p_source_ref;
    if v_title is null then
      return jsonb_build_object('ok', false);
    end if;
  elsif v_kind = 'personal' then
    select d.title, d.starts_on into v_title, v_date
      from public.dates_personal_planner d
     where d.id = p_source_ref and d.user_id = v_me;
    if v_title is null then
      return jsonb_build_object('ok', false);
    end if;
  elsif v_kind <> 'manual' then
    return jsonb_build_object('ok', false);
  end if;
  if char_length(v_title) not between 1 and 90
     or v_date is null then
    return jsonb_build_object('ok', false);
  end if;
  loop
    v_try := v_try + 1;
    v_code := upper(substr(md5(random()::text
      || clock_timestamp()::text || v_me::text), 1, 6));
    begin
      insert into public.dates_group_plans
        (code, created_by, title, plan_date, source_kind,
         source_ref)
      values (v_code, v_me, v_title, v_date, v_kind,
        case when v_kind = 'manual' then null
             else p_source_ref end)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_try >= 10 then
        return jsonb_build_object('ok', false);
      end if;
    end;
  end loop;
  insert into public.dates_group_plan_members
    (plan_id, user_id) values (v_id, v_me);
  perform public.bump_lifetime_stat('dates_group_plans_created');
  perform public.bump_daily_stat('dates_group_plans_created');
  return jsonb_build_object('ok', true, 'id', v_id,
    'code', v_code);
end;
$$;
revoke all on function public.create_dates_group_plan(
  text, date, text, uuid) from public, anon;
grant execute on function public.create_dates_group_plan(
  text, date, text, uuid) to authenticated;

create or replace function public.join_dates_group_plan(
  p_code text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_plan public.dates_group_plans%rowtype;
  v_members integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  select * into v_plan from public.dates_group_plans t
   where t.code = upper(trim(coalesce(p_code, '')))
     and public.dates_group_plan_open(t.id);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  if public.is_dates_group_plan_member(v_plan.id, v_me) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_members
    from public.dates_group_plan_members m
   where m.plan_id = v_plan.id;
  if v_members >= 30 then
    return jsonb_build_object('ok', false, 'full', true);
  end if;
  insert into public.dates_group_plan_members
    (plan_id, user_id) values (v_plan.id, v_me)
  on conflict (plan_id, user_id) do nothing;
  perform public.bump_lifetime_stat('dates_group_plan_joins');
  perform public.bump_daily_stat('dates_group_plan_joins');
  return jsonb_build_object('ok', true, 'id', v_plan.id);
end;
$$;
revoke all on function public.join_dates_group_plan(text)
  from public, anon;
grant execute on function public.join_dates_group_plan(text)
  to authenticated;

create or replace function public.add_dates_group_plan_item(
  p_plan uuid, p_title text, p_assignee text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_assignee uuid;
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_title) not between 1 and 160
     or not public.is_dates_group_plan_member(p_plan, v_me)
     or not public.dates_group_plan_open(p_plan) then
    return jsonb_build_object('ok', false);
  end if;
  if nullif(trim(coalesce(p_assignee, '')), '') is not null then
    select m.user_id into v_assignee
      from public.dates_group_plan_members m
      join public.user_profiles p on p.id = m.user_id
     where m.plan_id = p_plan
       and lower(p.username) = lower(trim(
         replace(p_assignee, '@', '')));
    if v_assignee is null then
      return jsonb_build_object('ok', false);
    end if;
  end if;
  insert into public.dates_group_plan_items
    (plan_id, created_by, assignee_id, title)
  values (p_plan, v_me, v_assignee, v_title)
  returning id into v_id;
  perform public.bump_lifetime_stat(
    'dates_group_plan_items_added');
  perform public.bump_daily_stat('dates_group_plan_items_added');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_dates_group_plan_item(uuid, text, text)
  from public, anon;
grant execute on function
  public.add_dates_group_plan_item(uuid, text, text)
  to authenticated;

create or replace function public.set_dates_group_plan_item_done(
  p_item uuid, p_done boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_updated integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  update public.dates_group_plan_items k
     set done = coalesce(p_done, false)
   where k.id = p_item
     and public.is_dates_group_plan_member(k.plan_id, v_me)
     and public.dates_group_plan_open(k.plan_id);
  get diagnostics v_updated = row_count;
  return jsonb_build_object('ok', v_updated > 0);
end;
$$;
revoke all on function
  public.set_dates_group_plan_item_done(uuid, boolean)
  from public, anon;
grant execute on function
  public.set_dates_group_plan_item_done(uuid, boolean)
  to authenticated;

-- Deleting an item you added (or any, for the creator)
-- always works.
create or replace function public.delete_dates_group_plan_item(
  p_item uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.dates_group_plan_items k
   where k.id = p_item
     and (k.created_by = v_me or exists (
       select 1 from public.dates_group_plans t
        where t.id = k.plan_id and t.created_by = v_me));
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_dates_group_plan_item(uuid)
  from public, anon;
grant execute on function public.delete_dates_group_plan_item(uuid)
  to authenticated;

-- Leaving always works; the creator closes instead so the
-- plan stays on everyone's list as closed/past.
create or replace function public.leave_dates_group_plan(
  p_plan uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_creator uuid;
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select t.created_by into v_creator
    from public.dates_group_plans t where t.id = p_plan;
  if v_creator is null
     or not public.is_dates_group_plan_member(p_plan, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if v_creator = v_me then
    update public.dates_group_plans t
       set closed_at = coalesce(t.closed_at, now())
     where t.id = p_plan;
    return jsonb_build_object('ok', true, 'closed', true);
  end if;
  delete from public.dates_group_plan_members m
   where m.plan_id = p_plan and m.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.leave_dates_group_plan(uuid)
  from public, anon;
grant execute on function public.leave_dates_group_plan(uuid)
  to authenticated;

create or replace function public.add_dates_group_plan_note(
  p_plan uuid, p_body text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.dates_group_plan_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_body) not between 1 and 300
     or not public.is_dates_group_plan_member(p_plan, v_me)
     or not public.dates_group_plan_open(p_plan) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.dates_group_plan_notes
    (plan_id, user_id, body)
  values (p_plan, v_me, v_body)
  returning id into v_id;
  perform public.bump_lifetime_stat('dates_group_plan_notes');
  perform public.bump_daily_stat('dates_group_plan_notes');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.add_dates_group_plan_note(uuid, text)
  from public, anon;
grant execute on function
  public.add_dates_group_plan_note(uuid, text) to authenticated;

create or replace function public.delete_dates_group_plan_note(
  p_note uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.dates_group_plan_notes n
   where n.id = p_note and n.user_id = v_me;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function public.delete_dates_group_plan_note(uuid)
  from public, anon;
grant execute on function public.delete_dates_group_plan_note(uuid)
  to authenticated;

create or replace function public.admin_dates_group_plan_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'groupPlanViews',
      public.lifetime_stat('dates_group_plan_views'),
    'groupPlanViewsToday',
      public.daily_stat('dates_group_plan_views'),
    'groupPlansCreated',
      public.lifetime_stat('dates_group_plans_created'),
    'groupPlansCreatedToday',
      public.daily_stat('dates_group_plans_created'),
    'groupPlansOpenNow', (select count(*)
      from public.dates_group_plans t
      where public.dates_group_plan_open(t.id)),
    'groupPlanMembersNow', (select count(*)
      from public.dates_group_plan_members),
    'groupPlanJoins',
      public.lifetime_stat('dates_group_plan_joins'),
    'groupPlanJoinsToday',
      public.daily_stat('dates_group_plan_joins'),
    'groupPlanItemsNow', (select count(*)
      from public.dates_group_plan_items),
    'groupPlanItemsDoneNow', (select count(*)
      from public.dates_group_plan_items where done),
    'groupPlanItemsAdded',
      public.lifetime_stat('dates_group_plan_items_added'),
    'groupPlanLinkedNow', (select count(*)
      from public.dates_group_plans
      where source_kind <> 'manual'),
    'groupPlanNotesNow', (select count(*)
      from public.dates_group_plan_notes),
    'groupPlanNotesAdded',
      public.lifetime_stat('dates_group_plan_notes'));
end;
$$;
revoke all on function public.admin_dates_group_plan_stats()
  from public, anon;
grant execute on function public.admin_dates_group_plan_stats()
  to authenticated;

-- Copy search party: member-checked, count-only, members/
-- places/notes counted from the real party. Needs the
-- search party on.
create or replace function
  public.lost_found_search_party_copy_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.lost_found_search_party_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'lost_found_search_party_copy_enabled'
        and value = 'false');
$$;
revoke all on function
  public.lost_found_search_party_copy_enabled()
  from public, anon, authenticated;

create or replace function
  public.record_lost_found_search_party_copy(p_party uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_members integer;
  v_places integer;
  v_notes integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_copy_enabled()
     or not public.is_lost_found_search_party_member(
       p_party, v_me) then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into v_members
    from public.lost_found_search_party_members m
   where m.party_id = p_party;
  select count(*) into v_places
    from public.lost_found_search_party_places k
   where k.party_id = p_party;
  select count(*) into v_notes
    from public.lost_found_search_party_notes n
   where n.party_id = p_party;
  perform public.bump_lifetime_stat(
    'lost_found_search_party_copies');
  perform public.bump_daily_stat(
    'lost_found_search_party_copies');
  perform public.bump_lifetime_stat(
    'lost_found_search_party_copy_members', v_members);
  perform public.bump_lifetime_stat(
    'lost_found_search_party_copy_places', v_places);
  perform public.bump_lifetime_stat(
    'lost_found_search_party_copy_notes', v_notes);
  return jsonb_build_object('ok', true,
    'members', v_members, 'places', v_places,
    'notes', v_notes);
end;
$$;
revoke all on function
  public.record_lost_found_search_party_copy(uuid)
  from public, anon;
grant execute on function
  public.record_lost_found_search_party_copy(uuid)
  to authenticated;

create or replace function
  public.admin_lost_found_search_party_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'searchPartyCopies',
      public.lifetime_stat('lost_found_search_party_copies'),
    'searchPartyCopiesToday',
      public.daily_stat('lost_found_search_party_copies'),
    'searchPartyCopyMembers', public.lifetime_stat(
      'lost_found_search_party_copy_members'),
    'searchPartyCopyPlaces', public.lifetime_stat(
      'lost_found_search_party_copy_places'),
    'searchPartyCopyNotes', public.lifetime_stat(
      'lost_found_search_party_copy_notes'));
end;
$$;
revoke all on function
  public.admin_lost_found_search_party_copy_stats()
  from public, anon;
grant execute on function
  public.admin_lost_found_search_party_copy_stats()
  to authenticated;

-- Same party read as v552, plus whether copying is on so
-- the button stays honest if Admin toggles mid-session.
create or replace function public.my_lost_found_search_parties(
  p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.lost_found_search_party_enabled() then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'parties', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'lost_found_search_party_views');
    perform public.bump_daily_stat(
      'lost_found_search_party_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', public.lost_found_search_party_copy_enabled(),
    'parties', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'item', t.item,
        'lastSeen', t.last_seen, 'createdAt', t.created_at,
        'isCreator', t.created_by = v_me,
        'status', case
          when t.found_at is not null then 'found'
          when t.closed_at is not null then 'closed'
          else 'open' end,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'username', p.username,
            'isMe', m.user_id = v_me,
            'isCreator', m.user_id = t.created_by)
            order by m.joined_at)
          from public.lost_found_search_party_members m
          left join public.user_profiles p on p.id = m.user_id
          where m.party_id = t.id), '[]'::jsonb),
        'places', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', k.id, 'title', k.title,
            'done', k.done, 'isMine', k.created_by = v_me,
            'assigneeUsername', p.username)
            order by k.done, k.created_at)
          from public.lost_found_search_party_places k
          left join public.user_profiles p
            on p.id = k.assignee_id
          where k.party_id = t.id), '[]'::jsonb),
        'notes', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', n.id, 'username', p.username,
            'isMe', n.user_id = v_me, 'body', n.body,
            'createdAt', n.created_at) order by n.created_at)
          from public.lost_found_search_party_notes n
          left join public.user_profiles p on p.id = n.user_id
          where n.party_id = t.id), '[]'::jsonb))
        order by t.created_at desc)
      from public.lost_found_search_parties t
      where public.is_lost_found_search_party_member(t.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_lost_found_search_parties(boolean)
  from public, anon;
grant execute on function public.my_lost_found_search_parties(boolean)
  to authenticated;

notify pgrst, 'reload schema';
