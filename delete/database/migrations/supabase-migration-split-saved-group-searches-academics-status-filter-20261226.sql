-- Split saved group searches (v648 BIG) +
-- Academics saved assignment search status
-- filter (v648 SMALL).
-- Saved group searches: a signed-in person keeps
-- their own searches only (a keyword plus a
-- scope: all my groups, created by me, or member
-- of); the line naming their own split groups
-- that match is worked out on open, nothing about
-- a match is stored and no alerts are sent.
-- Status filter: plain All plus each central
-- status present in your own saved assignment
-- searches, composing with the own-search text;
-- only a count of uses is recorded, never which
-- status. Lifetime counters only grow. Bounds
-- mirror SPLIT.groupSavedSearches and
-- ACADEMICS.assignments.savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('split_saved_group_searches_enabled', 'true'),
  ('academics_saved_assignment_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_group_searches_added', 0),
  ('split_saved_group_searches_edited', 0),
  ('split_saved_group_searches_deleted', 0),
  ('split_saved_group_searches_views', 0),
  ('academics_saved_assignment_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_group_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default 'all'
    check (scope in ('all', 'creator', 'member')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_group_searches_user_idx
  on public.split_saved_group_searches
  (user_id, created_at desc);

alter table public.split_saved_group_searches
  enable row level security;
revoke all on public.split_saved_group_searches
  from public, anon;
revoke all on public.split_saved_group_searches
  from authenticated;
grant select on public.split_saved_group_searches
  to authenticated;
drop policy if exists
  "Own split saved group searches only"
  on public.split_saved_group_searches;
create policy
  "Own split saved group searches only"
  on public.split_saved_group_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_group_searches')
  then
    alter publication supabase_realtime add table
      public.split_saved_group_searches;
  end if;
end $$;

create or replace function
  public.split_saved_group_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'split_saved_group_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_group_searches_enabled()
  from public, anon, authenticated;

-- Own saved searches and own groups always (so
-- deleting works while off). Groups are only the
-- ones the caller is a member of, with member
-- @usernames for matching.
create or replace function
  public.my_split_saved_group_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_group_searches_enabled();
  v_parent boolean := public.split_groups_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_group_searches_views');
    perform public.bump_daily_stat(
      'split_saved_group_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.split_saved_group_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', g.id,
          'name', g.name,
          'createdBy', g.created_by,
          'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                'username', p.username)
              order by p.username)
            from public.split_group_members m
            join public.user_profiles p
              on p.id = m.user_id
            where m.group_id = g.id), '[]'::jsonb))
        order by g.created_at)
      from public.split_groups g
      where public.is_split_group_member(g.id, v_me)),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_group_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_group_searches(boolean)
  to authenticated;

create or replace function
  public.save_split_saved_group_search(
    p_id uuid,
    p_keyword text,
    p_scope text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_scope text := btrim(coalesce(p_scope, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.split_saved_group_searches_enabled()
      or not public.split_groups_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) < 2
      or char_length(v_keyword) > 80
      or v_scope not in ('all', 'creator', 'member')
  then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_group_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.split_saved_group_searches (
      user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_group_searches_added');
    perform public.bump_daily_stat(
      'split_saved_group_searches_added');
  else
    update public.split_saved_group_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_group_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_group_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_group_search(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_group_search(uuid, text, text)
  to authenticated;

create or replace function
  public.delete_split_saved_group_search(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_group_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_group_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_group_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_group_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_group_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_group_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedGroupSearchesNow',
      (select count(*)
        from public.split_saved_group_searches),
    'splitSavedGroupSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_group_searches),
    'splitSavedGroupSearchesAdded',
      public.lifetime_stat(
        'split_saved_group_searches_added'),
    'splitSavedGroupSearchesAddedToday',
      public.daily_stat(
        'split_saved_group_searches_added'),
    'splitSavedGroupSearchesEdited',
      public.lifetime_stat(
        'split_saved_group_searches_edited'),
    'splitSavedGroupSearchesDeleted',
      public.lifetime_stat(
        'split_saved_group_searches_deleted'),
    'splitSavedGroupSearchViews',
      public.lifetime_stat(
        'split_saved_group_searches_views'),
    'splitSavedGroupSearchViewsToday',
      public.daily_stat(
        'split_saved_group_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_group_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_group_search_stats()
  to authenticated;

-- Academics saved assignment searches read gains
-- the status filter toggle state (v648 SMALL);
-- otherwise the v647 read is unchanged.
create or replace function
  public.academics_saved_assignment_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_assignment_searches_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_assignment_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_assignment_search_status_filter_enabled()
  from public, anon, authenticated;

create or replace function
  public.my_academics_saved_assignment_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_assignment_searches_enabled();
  v_parent boolean :=
    public.academics_assignments_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_assignment_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_assignment_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .academics_saved_assignment_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'statusScope', s.status_scope,
          'createdAt', s.created_at)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_assignment_searches s
      where s.user_id = v_me),
      '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
          'subject', a.subject,
          'title', a.title,
          'dueOn', a.due_on,
          'status', a.status)
        order by (a.status = 'done'), a.due_on,
          a.created_at)
      from public.academics_assignments a
      where a.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_assignment_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_assignment_searches(boolean)
  to authenticated;

-- Count a status-filter use; never which status.
create or replace function
  public.record_academics_saved_assignment_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_assignment_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_assignment_search_status_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_assignment_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_assignment_search_status_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_assignment_search_status_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_assignment_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedAssignmentSearchStatusFilterUses',
      public.lifetime_stat(
        'academics_saved_assignment_search_status_filter_uses'),
    'academicsSavedAssignmentSearchStatusFilterUsesToday',
      public.daily_stat(
        'academics_saved_assignment_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_assignment_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_assignment_search_status_filter_stats()
  to authenticated;
