-- Coding saved practice-club searches
-- (v721 BIG) + Academics saved
-- revision-club search status filter
-- (v721 SMALL).
-- Saved practice-club searches: a
-- signed-in person keeps their own
-- searches only (a keyword plus an
-- optional status scope from the
-- central practice club status
-- wording Open/Closed and/or an
-- optional topic in their own
-- words); the line naming only
-- practice clubs they created or are
-- a member of (name, topic and
-- status only; keyword matches name,
-- topic or status; a chosen status
-- or topic restricts) is worked out
-- on open on the server for the owner
-- only. Club code, other members,
-- weekly goal, solved entries and board
-- are never matched on and never in the
-- payload; no aggregate counts.
-- Nothing about a match is stored and
-- no alerts are sent.
-- Status filter: plain All plus each
-- status present in your own saved
-- revision-club searches (any-status
-- only under All), central order,
-- composing with the own-search text.
-- Only a count of uses is recorded,
-- never which status. Lifetime
-- counters only grow. Bounds mirror
-- CODING.practiceClub.savedSearches,
-- CODING.practiceClub.statusLabels
-- and ACADEMICS.revisionClub
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('coding_saved_practice_club_searches_enabled',
    'true'),
  ('academics_saved_revision_club_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_saved_practice_club_searches_added', 0),
  ('coding_saved_practice_club_searches_edited', 0),
  ('coding_saved_practice_club_searches_deleted', 0),
  ('coding_saved_practice_club_searches_views', 0),
  ('academics_saved_revision_club_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_saved_practice_club_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'closed')),
  topic text not null default ''
    check (char_length(btrim(topic)) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_saved_practice_club_searches_user_idx
  on public.coding_saved_practice_club_searches
  (user_id, created_at desc);

alter table
  public.coding_saved_practice_club_searches
  enable row level security;
revoke all on
  public.coding_saved_practice_club_searches
  from public, anon;
revoke all on
  public.coding_saved_practice_club_searches
  from authenticated;
grant select on
  public.coding_saved_practice_club_searches
  to authenticated;
drop policy if exists
  "Own coding saved practice club searches only"
  on public.coding_saved_practice_club_searches;
create policy
  "Own coding saved practice club searches only"
  on public.coding_saved_practice_club_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_saved_practice_club_searches')
  then
    alter publication supabase_realtime add table
      public.coding_saved_practice_club_searches;
  end if;
end $$;

create or replace function
  public.coding_saved_practice_club_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'coding_saved_practice_club_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_saved_practice_club_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public
    .coding_saved_practice_club_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_practice_club_enabled();
$$;
revoke all on function
  public
    .coding_saved_practice_club_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- practice clubs you created or are
-- a member of, name and status only.
-- Club code, other members, weekly goal,
-- solved entries and board are never
-- matched on and never in the payload.
-- None while off or while practice
-- club is off. Status: closed, else
-- open, as my_coding_practice_clubs.
create or replace function
  public.my_coding_saved_practice_club_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .coding_saved_practice_club_searches_enabled();
  v_parent boolean := public
    .coding_saved_practice_club_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_saved_practice_club_searches_views');
    perform public.bump_daily_stat(
      'coding_saved_practice_club_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'topic', s.topic,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', t.name,
                  'topic', t.topic,
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.created_at, t.id)
              from public.coding_practice_clubs t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.topic)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as top) sj
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .coding_practice_club_members mine
                    where mine.club_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (s.topic = ''
                  or lower(t.topic) like
                    '%' || sj.top || '%')
                and (lower(t.name) like
                      '%' || k.kw || '%'
                  or lower(t.topic) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_saved_practice_club_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_saved_practice_club_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_saved_practice_club_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central practice club
-- status (or empty for any status).
create or replace function
  public.save_coding_saved_practice_club_search(
    p_id uuid,
    p_keyword text,
    p_status text,
    p_topic text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .coding_saved_practice_club_searches_enabled()
      or not public
        .coding_saved_practice_club_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_topic) > 80
      or v_status not in ('', 'open', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_saved_practice_club_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.coding_saved_practice_club_searches (
        user_id, keyword, status, topic)
    values (v_me, v_keyword, v_status, v_topic)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_saved_practice_club_searches_added');
    perform public.bump_daily_stat(
      'coding_saved_practice_club_searches_added');
  else
    update public.coding_saved_practice_club_searches
    set keyword = v_keyword,
        status = v_status,
        topic = v_topic,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_saved_practice_club_searches_edited');
    perform public.bump_daily_stat(
      'coding_saved_practice_club_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_saved_practice_club_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_saved_practice_club_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_saved_practice_club_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from
    public.coding_saved_practice_club_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_saved_practice_club_searches_deleted');
  perform public.bump_daily_stat(
    'coding_saved_practice_club_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_saved_practice_club_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_saved_practice_club_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_saved_practice_club_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingSavedPracticeClubSearchesNow',
      (select count(*)
        from public.coding_saved_practice_club_searches),
    'codingSavedPracticeClubSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_saved_practice_club_searches),
    'codingSavedPracticeClubSearchesAdded',
      public.lifetime_stat(
        'coding_saved_practice_club_searches_added'),
    'codingSavedPracticeClubSearchesAddedToday',
      public.daily_stat(
        'coding_saved_practice_club_searches_added'),
    'codingSavedPracticeClubSearchesEdited',
      public.lifetime_stat(
        'coding_saved_practice_club_searches_edited'),
    'codingSavedPracticeClubSearchesDeleted',
      public.lifetime_stat(
        'coding_saved_practice_club_searches_deleted'),
    'codingSavedPracticeClubSearchViews',
      public.lifetime_stat(
        'coding_saved_practice_club_searches_views'),
    'codingSavedPracticeClubSearchViewsToday',
      public.daily_stat(
        'coding_saved_practice_club_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_saved_practice_club_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_saved_practice_club_search_stats()
  to authenticated;

create or replace function
  public
    .academics_saved_revision_club_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .academics_saved_revision_club_searches_enabled()
    and public
      .academics_saved_revision_club_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_revision_club_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .academics_saved_revision_club_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved revision-club searches read gains
-- the status filter toggle state (v720
-- SMALL); otherwise the v720 read is
-- unchanged. Own saved searches always
-- (so deleting works while off).
-- Matches are only revision clubs you
-- created or are a member of, name, subject
-- and status only. Club code,
-- other members, weekly goal,
-- sessions and board
-- are never matched on and never in
-- the payload. None while off or while
-- revision club is off.
create or replace function
  public.my_academics_saved_revision_club_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_saved_revision_club_searches_enabled();
  v_parent boolean := public
    .academics_saved_revision_club_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_revision_club_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_revision_club_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .academics_saved_revision_club_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'subject', s.subject,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', t.name,
                  'subject', t.subject,
                  'status', st.status,
                  'isOwn', t.created_by = v_me)
                order by (t.created_by = v_me) desc,
                  t.created_at, t.id)
              from public.revision_clubs t
              cross join lateral (select case
                when t.closed_at is not null
                  then 'closed'
                else 'open' end as status) st
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.subject)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as subj) sj
              where (t.created_by = v_me
                  or exists (select 1
                    from public
                      .revision_club_members mine
                    where mine.club_id = t.id
                      and mine.user_id = v_me))
                and (s.status = ''
                  or st.status = s.status)
                and (s.subject = ''
                  or lower(t.subject) like
                    '%' || sj.subj || '%')
                and (lower(t.name) like
                      '%' || k.kw || '%'
                  or lower(t.subject) like
                      '%' || k.kw || '%'
                  or lower(st.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_revision_club_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_revision_club_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_revision_club_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_academics_saved_revision_club_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_revision_club_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_revision_club_search_status_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_revision_club_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_academics_saved_revision_club_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_academics_saved_revision_club_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_academics_saved_revision_club_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedRevisionClubSearchStatusFilterUses',
      public.lifetime_stat(
        'academics_saved_revision_club_search_status_filter_uses'),
    'academicsSavedRevisionClubSearchStatusFilterUsesToday',
      public.daily_stat(
        'academics_saved_revision_club_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_academics_saved_revision_club_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_academics_saved_revision_club_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
