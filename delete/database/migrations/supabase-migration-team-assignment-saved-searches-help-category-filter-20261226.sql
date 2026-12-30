-- Academics saved team-assignment searches
-- (v698 BIG) + People saved help search
-- category filter (v698 SMALL).
-- Saved team-assignment searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional subject in their own words, as
-- the board uses, and/or an optional
-- status from the central team assignment
-- statuses); the line naming team
-- assignments they belong to only (title,
-- subject, status and due date as the
-- board shows them; keyword matches
-- title, subject or status; a chosen
-- subject or status restricts) is worked
-- out on open on the server for members
-- only. Status comes from subtask
-- progress exactly as the board shows it:
-- done when at least one subtask and all
-- done, doing when any subtask is doing
-- or some are done, else planned. Notes,
-- subtasks, comments and the member list
-- are never in the payload. Nothing about
-- a match is stored and no alerts are
-- sent. Category filter: plain All plus
-- each central category present in your
-- own saved help searches (any-category
-- searches only under All), central
-- category order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which category.
-- Lifetime counters only grow. Bounds
-- mirror ACADEMICS.teamAssignments,
-- ACADEMICS.teamAssignments.savedSearches,
-- PEOPLE.helpBoard.savedSearches and
-- PEOPLE.helpBoard.savedSearches
-- .categoryFilter.

insert into public.site_settings (key, value) values
  ('team_assignment_saved_searches_enabled', 'true'),
  ('people_saved_help_searches_category_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('team_assignment_saved_searches_added', 0),
  ('team_assignment_saved_searches_edited', 0),
  ('team_assignment_saved_searches_deleted', 0),
  ('team_assignment_saved_searches_views', 0),
  ('people_saved_help_search_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.team_assignment_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  subject text not null default ''
    check (char_length(btrim(subject)) <= 80),
  status text not null default ''
    check (status in ('', 'planned', 'doing', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  team_assignment_saved_searches_user_idx
  on public.team_assignment_saved_searches
  (user_id, created_at desc);

alter table public.team_assignment_saved_searches
  enable row level security;
revoke all on public.team_assignment_saved_searches
  from public, anon;
revoke all on public.team_assignment_saved_searches
  from authenticated;
grant select on public.team_assignment_saved_searches
  to authenticated;
drop policy if exists
  "Own team assignment saved searches only"
  on public.team_assignment_saved_searches;
create policy
  "Own team assignment saved searches only"
  on public.team_assignment_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'team_assignment_saved_searches')
  then
    alter publication supabase_realtime add table
      public.team_assignment_saved_searches;
  end if;
end $$;

create or replace function
  public.team_assignment_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'team_assignment_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.team_assignment_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.team_assignment_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.team_assignments_enabled();
$$;
revoke all on function
  public.team_assignment_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are team
-- assignments you belong to only: title,
-- subject, status and due date. Notes,
-- subtasks, comments and the member list
-- are never in the payload. None while
-- off or while team assignments are off.
create or replace function
  public.my_team_assignment_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .team_assignment_saved_searches_enabled();
  v_parent boolean := public
    .team_assignment_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'team_assignment_saved_searches_views');
    perform public.bump_daily_stat(
      'team_assignment_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', a.title,
                  'subject', a.subject,
                  'status', a.derived_status,
                  'dueOn', a.due_on)
                order by a.due_on, a.created_at desc, a.id)
              from (
                select t.id, t.title, t.subject,
                  t.due_on, t.created_at,
                  case
                    when count(st.id) > 0
                      and count(st.id) filter (
                        where st.status = 'done')
                        = count(st.id)
                      then 'done'
                    when count(st.id) filter (
                        where st.status in
                          ('doing', 'done')) > 0
                      then 'doing'
                    else 'planned' end
                    as derived_status
                from public.team_assignments t
                join public.team_assignment_members m
                  on m.assignment_id = t.id
                  and m.user_id = v_me
                left join
                  public.team_assignment_subtasks st
                  on st.assignment_id = t.id
                group by t.id, t.title, t.subject,
                  t.due_on, t.created_at) a
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.subject = ''
                  or lower(a.subject) like
                    '%' || replace(replace(replace(
                      lower(btrim(s.subject)),
                      '\', '\\'), '%', '\%'),
                      '_', '\_') || '%')
                and (s.status = ''
                  or a.derived_status = s.status)
                and (lower(a.title) like
                      '%' || k.kw || '%'
                  or lower(a.subject) like
                      '%' || k.kw || '%'
                  or lower(a.derived_status) like
                      '%' || k.kw || '%'
                  or lower(case a.derived_status
                       when 'planned' then 'Planned'
                       when 'doing' then 'Doing'
                       when 'done' then 'Done'
                       else a.derived_status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.team_assignment_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_team_assignment_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_team_assignment_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Subject is your own words (or empty for
-- any); status is a central team
-- assignment status (or empty for any).
create or replace function
  public.save_team_assignment_saved_search(
    p_id uuid,
    p_keyword text,
    p_subject text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.team_assignment_saved_searches_enabled()
      or not public
        .team_assignment_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_subject) > 80
      or v_status not in ('', 'planned', 'doing',
        'done') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.team_assignment_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.team_assignment_saved_searches (
        user_id, keyword, subject, status)
    values (v_me, v_keyword, v_subject, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'team_assignment_saved_searches_added');
    perform public.bump_daily_stat(
      'team_assignment_saved_searches_added');
  else
    update public.team_assignment_saved_searches
    set keyword = v_keyword,
        subject = v_subject,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'team_assignment_saved_searches_edited');
    perform public.bump_daily_stat(
      'team_assignment_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_team_assignment_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_team_assignment_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_team_assignment_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.team_assignment_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'team_assignment_saved_searches_deleted');
  perform public.bump_daily_stat(
    'team_assignment_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_team_assignment_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_team_assignment_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_team_assignment_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'teamAssignmentSavedSearchesNow',
      (select count(*)
        from public.team_assignment_saved_searches),
    'teamAssignmentSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.team_assignment_saved_searches),
    'teamAssignmentSavedSearchesAdded',
      public.lifetime_stat(
        'team_assignment_saved_searches_added'),
    'teamAssignmentSavedSearchesAddedToday',
      public.daily_stat(
        'team_assignment_saved_searches_added'),
    'teamAssignmentSavedSearchesEdited',
      public.lifetime_stat(
        'team_assignment_saved_searches_edited'),
    'teamAssignmentSavedSearchesDeleted',
      public.lifetime_stat(
        'team_assignment_saved_searches_deleted'),
    'teamAssignmentSavedSearchViews',
      public.lifetime_stat(
        'team_assignment_saved_searches_views'),
    'teamAssignmentSavedSearchViewsToday',
      public.daily_stat(
        'team_assignment_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_team_assignment_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_team_assignment_saved_search_stats()
  to authenticated;

create or replace function
  public.people_saved_help_search_category_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .people_saved_help_searches_enabled()
    and public
      .people_saved_help_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'people_saved_help_searches_category_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.people_saved_help_search_category_filter_enabled()
  from public, anon, authenticated;

-- People saved help searches read gains
-- the category filter toggle state (v698
-- SMALL); otherwise the v697 read is
-- unchanged.
create or replace function
  public.my_people_saved_help_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_help_searches_enabled();
  v_parent boolean := public
    .people_saved_help_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_help_searches_views');
    perform public.bump_daily_stat(
      'people_saved_help_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'categoryFilterEnabled', public
      .people_saved_help_search_category_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', r.title,
                  'category', r.category,
                  'status', r.status,
                  'requesterUsername',
                    coalesce(rp.username, ''))
                order by r.created_at desc, r.id)
              from public.people_help_requests r
              join public.user_profiles rp
                on rp.id = r.requester_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.category = ''
                  or r.category = s.category)
                and (s.status = ''
                  or r.status = s.status)
                and (r.requester_id = v_me
                  or r.helper_id = v_me
                  or exists (
                    select 1
                    from public.people_help_offers o
                    where o.request_id = r.id
                      and o.helper_id = v_me)
                  or (r.status = 'open'
                    and rp.is_active = true
                    and rp.is_discoverable = true
                    and rp.username is not null))
                and (r.requester_id = v_me
                  or not exists (
                    select 1 from public.user_blocks b
                    where (b.blocker_id = v_me
                        and b.blocked_id
                          = r.requester_id)
                      or (b.blocker_id = r.requester_id
                        and b.blocked_id = v_me)))
                and (lower(r.title) like
                      '%' || k.kw || '%'
                  or lower(r.category) like
                      '%' || k.kw || '%'
                  or lower(coalesce(rp.username, ''))
                      like '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'
                  or lower(case r.status
                       when 'open' then 'Open'
                       when 'accepted'
                         then 'Helper accepted'
                       when 'done_marked'
                         then 'Marked done — waiting to confirm'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       else r.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_help_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_help_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_help_searches(boolean)
  to authenticated;

-- Count a category-filter use; never
-- which category.
create or replace function
  public.record_people_saved_help_search_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .people_saved_help_search_category_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_help_search_category_filter_uses');
  perform public.bump_daily_stat(
    'people_saved_help_search_category_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_people_saved_help_search_category_filter()
  from public, anon;
grant execute on function
  public.record_people_saved_help_search_category_filter()
  to authenticated;

create or replace function
  public.admin_people_saved_help_search_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedHelpSearchCategoryFilterUses',
      public.lifetime_stat(
        'people_saved_help_search_category_filter_uses'),
    'peopleSavedHelpSearchCategoryFilterUsesToday',
      public.daily_stat(
        'people_saved_help_search_category_filter_uses'));
end;
$$;
revoke all on function
  public.admin_people_saved_help_search_category_filter_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_help_search_category_filter_stats()
  to authenticated;
