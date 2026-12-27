-- Club member directory (v618 BIG) + Coding revision
-- queue confidence filter (v618 SMALL).
-- Directory: a signed-in person adds their own club
-- memberships (a central club + central role) and
-- chooses per membership whether it shows, by
-- @username, to signed-in people; blocked pairs never
-- see each other. Edit or leave your own listings.
-- No public aggregate counts. Filter: plain All /
-- Shaky / Okay / Confident over your own revision
-- queue, composing with search and topic/status;
-- only a count of uses is recorded. Lifetime
-- counters only grow. Bounds mirror
-- CLUBS.memberDirectory (clubs from CLUBS.items,
-- roles central there) and
-- CODING.revisionQueue.confidenceFilter.

insert into public.site_settings (key, value) values
  ('clubs_member_directory_enabled', 'true'),
  ('coding_revision_queue_confidence_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('clubs_member_directory_added', 0),
  ('clubs_member_directory_edited', 0),
  ('clubs_member_directory_left', 0),
  ('clubs_member_directory_views', 0),
  ('coding_revision_confidence_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.club_member_directory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  club_slug text not null
    check (club_slug in ('astronomy', 'cipher', 'cybros',
      'e-cell', 'finlogue', 'phoenix', 'qbit', 'tedx',
      'aaveg', 'capriccio', 'eminence', 'fundoo',
      'imagination', 'insignia', 'rendition', 'sankalp',
      'vignette', 'badminton', 'basketball', 'carrom',
      'chess', 'cricket', 'football', 'kabaddi',
      'lawn-tennis', 'squash', 'table-tennis',
      'volleyball', 'zenith')),
  role text not null default 'member'
    check (role in ('member', 'core', 'lead',
      'coordinator', 'volunteer')),
  visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, club_slug)
);
create index if not exists club_member_directory_visible_idx
  on public.club_member_directory (visible, club_slug);

alter table public.club_member_directory
  enable row level security;
revoke all on public.club_member_directory
  from public, anon;
revoke all on public.club_member_directory
  from authenticated;
grant select on public.club_member_directory
  to authenticated;
drop policy if exists "Own club memberships only"
  on public.club_member_directory;
create policy "Own club memberships only"
  on public.club_member_directory
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'club_member_directory') then
    alter publication supabase_realtime
      add table public.club_member_directory;
  end if;
end $$;

create or replace function
  public.clubs_member_directory_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'clubs_member_directory_enabled'
      and value = 'false');
$$;
revoke all on function public.clubs_member_directory_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_revision_confidence_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_revision_queue_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_revision_queue_confidence_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_revision_confidence_filter_enabled()
  from public, anon, authenticated;

-- Directory read: your own memberships always (so
-- leaving works while off); shown members only while
-- on, only opt-in visible rows, by @username, with
-- blocked pairs excluded in both directions.
create or replace function public.club_member_directory(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.clubs_member_directory_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled then
    perform public.bump_lifetime_stat(
      'clubs_member_directory_views');
    perform public.bump_daily_stat(
      'clubs_member_directory_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'mine', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', m.id,
          'clubSlug', m.club_slug,
          'role', m.role,
          'visible', m.visible,
          'createdAt', m.created_at)
        order by m.club_slug)
      from public.club_member_directory m
      where m.user_id = v_me),
      '[]'::jsonb),
    'members', case when not v_enabled then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'userId', m.user_id,
            'username', p.username,
            'clubSlug', m.club_slug,
            'role', m.role,
            'isMe', m.user_id = v_me)
          order by m.club_slug, p.username)
        from public.club_member_directory m
        join public.user_profiles p on p.id = m.user_id
        where m.visible
          and p.username is not null
          and btrim(p.username) <> ''
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_me
                   and b.blocked_id = m.user_id)
               or (b.blocker_id = m.user_id
                   and b.blocked_id = v_me))),
        '[]'::jsonb) end);
end;
$$;
revoke all on function public.club_member_directory(boolean)
  from public, anon;
grant execute on function public.club_member_directory(boolean)
  to authenticated;

-- Add or edit an own membership. One listing per
-- club per person; visibility is the person's choice.
create or replace function public.save_club_membership(
  p_id uuid, p_club_slug text, p_role text,
  p_visible boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.clubs_member_directory_enabled() then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if p_club_slug is null
     or p_club_slug not in ('astronomy', 'cipher', 'cybros',
       'e-cell', 'finlogue', 'phoenix', 'qbit', 'tedx',
       'aaveg', 'capriccio', 'eminence', 'fundoo',
       'imagination', 'insignia', 'rendition', 'sankalp',
       'vignette', 'badminton', 'basketball', 'carrom',
       'chess', 'cricket', 'football', 'kabaddi',
       'lawn-tennis', 'squash', 'table-tennis',
       'volleyball', 'zenith')
     or p_role is null
     or p_role not in ('member', 'core', 'lead',
       'coordinator', 'volunteer')
     or p_visible is null
  then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.club_member_directory
             where user_id = v_me
               and club_slug = p_club_slug
               and (p_id is null or id <> p_id)) then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    insert into public.club_member_directory (
      user_id, club_slug, role, visible)
    values (v_me, p_club_slug, p_role, p_visible)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'clubs_member_directory_added');
    perform public.bump_daily_stat(
      'clubs_member_directory_added');
    return jsonb_build_object('ok', true, 'id', v_id);
  end if;
  update public.club_member_directory
  set club_slug = p_club_slug, role = p_role,
      visible = p_visible, updated_at = now()
  where id = p_id and user_id = v_me
  returning id into v_id;
  if v_id is null then
    raise exception 'Own club memberships only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_member_directory_edited');
  perform public.bump_daily_stat(
    'clubs_member_directory_edited');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.save_club_membership(
  uuid, text, text, boolean) from public, anon;
grant execute on function public.save_club_membership(
  uuid, text, text, boolean) to authenticated;

-- Leaving your own listing still works while off.
create or replace function public.leave_club_membership(
  p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.club_member_directory
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own club memberships only';
  end if;
  perform public.bump_lifetime_stat(
    'clubs_member_directory_left');
  perform public.bump_daily_stat(
    'clubs_member_directory_left');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.leave_club_membership(uuid)
  from public, anon;
grant execute on function public.leave_club_membership(uuid)
  to authenticated;

create or replace function
  public.admin_clubs_member_directory_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsMemberDirectoryNow', (select count(*)
      from public.club_member_directory),
    'clubsMemberDirectoryPeopleNow',
      (select count(distinct user_id)
       from public.club_member_directory),
    'clubsMemberDirectoryVisibleNow', (select count(*)
      from public.club_member_directory where visible),
    'clubsMemberDirectoryHiddenNow', (select count(*)
      from public.club_member_directory where not visible),
    'clubsMemberDirectoryAdded', public.lifetime_stat(
      'clubs_member_directory_added'),
    'clubsMemberDirectoryAddedToday', public.daily_stat(
      'clubs_member_directory_added'),
    'clubsMemberDirectoryEdited', public.lifetime_stat(
      'clubs_member_directory_edited'),
    'clubsMemberDirectoryLeft', public.lifetime_stat(
      'clubs_member_directory_left'),
    'clubsMemberDirectoryViews', public.lifetime_stat(
      'clubs_member_directory_views'),
    'clubsMemberDirectoryViewsToday', public.daily_stat(
      'clubs_member_directory_views'));
end;
$$;
revoke all on function
  public.admin_clubs_member_directory_stats()
  from public, anon;
grant execute on function
  public.admin_clubs_member_directory_stats()
  to authenticated;

-- Own revision queue read gains the confidence-filter
-- toggle state (v618 SMALL); otherwise the v617 read
-- is unchanged.
create or replace function public.my_coding_revision_queue(
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false)
      and public.coding_revision_queue_enabled() then
    perform public.bump_lifetime_stat(
      'coding_revision_queue_board_views');
    perform public.bump_daily_stat(
      'coding_revision_queue_board_views');
  end if;
  return jsonb_build_object(
    'enabled', public.coding_revision_queue_enabled(),
    'confidenceFilterEnabled',
      public.coding_revision_confidence_filter_enabled(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', i.id,
          'title', i.title,
          'link', i.link,
          'platform', i.platform,
          'topic', i.topic,
          'dueDate', i.due_date,
          'confidence', i.confidence,
          'status', i.status,
          'doneOn', i.done_on,
          'createdAt', i.created_at,
          'logs', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', l.id,
                'outcome', l.outcome,
                'revisitedOn', l.revisited_on)
              order by l.revisited_on desc,
                l.created_at desc)
            from public.coding_revision_queue_logs l
            where l.item_id = i.id and l.user_id = v_me),
            '[]'::jsonb))
        order by i.created_at desc)
      from public.coding_revision_queue_items i
      where i.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function public.my_coding_revision_queue(boolean)
  from public, anon;
grant execute on function public.my_coding_revision_queue(boolean)
  to authenticated;

-- Count one confidence-filter use; never any detail.
create or replace function
  public.record_coding_revision_confidence_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.coding_revision_confidence_filter_enabled()
  then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_revision_confidence_filter_uses');
  perform public.bump_daily_stat(
    'coding_revision_confidence_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_revision_confidence_filter()
  from public, anon;
grant execute on function
  public.record_coding_revision_confidence_filter()
  to authenticated;

create or replace function
  public.admin_coding_revision_confidence_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'revisionConfidenceFilterUses', public.lifetime_stat(
      'coding_revision_confidence_filter_uses'),
    'revisionConfidenceFilterUsesToday', public.daily_stat(
      'coding_revision_confidence_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_revision_confidence_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_revision_confidence_filter_stats()
  to authenticated;
