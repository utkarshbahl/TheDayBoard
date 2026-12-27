-- People saved lend searches (v703
-- BIG) + Academics saved note-review
-- search status filter (v703 SMALL).
-- Saved lend searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional category,
-- kind and/or status from the central
-- lend & borrow lists); the line naming
-- lend & borrow posts exactly as the
-- board lets them see them (title,
-- category, kind, status and poster
-- @username; keyword matches title,
-- category, @username or status; a
-- chosen category, kind or status
-- restricts) is worked out on open on
-- the server reusing board visibility:
-- own posts in any status, other
-- people's active posts only with an
-- active discoverable profile, blocked
-- people excluded both ways. Condition
-- notes, notes, dates and loan details
-- are never in the payload. Nothing
-- about a match is stored and no
-- alerts are sent. Status filter:
-- plain All plus each central note
-- review status present in your own
-- saved note-review searches
-- (any-status searches only under
-- All), central status order, composing
-- with the own-search text. Only a
-- count of uses is recorded, never
-- which status. Lifetime counters only
-- grow. Bounds mirror PEOPLE.lendBorrow,
-- PEOPLE.lendBorrow.savedSearches,
-- ACADEMICS.noteReviews.savedSearches
-- and ACADEMICS.noteReviews
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('people_saved_lend_searches_enabled', 'true'),
  ('academics_note_review_saved_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_saved_lend_searches_added', 0),
  ('people_saved_lend_searches_edited', 0),
  ('people_saved_lend_searches_deleted', 0),
  ('people_saved_lend_searches_views', 0),
  ('academics_note_review_saved_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_saved_lend_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'Books & notes',
      'Calculator', 'Charger & cables',
      'Sports gear', 'Music gear', 'Tools',
      'Board games', 'Other')),
  kind text not null default ''
    check (kind in ('', 'lend', 'borrow')),
  status text not null default ''
    check (status in ('', 'active', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_saved_lend_searches_user_idx
  on public.people_saved_lend_searches
  (user_id, created_at desc);

alter table public.people_saved_lend_searches
  enable row level security;
revoke all on public.people_saved_lend_searches
  from public, anon;
revoke all on public.people_saved_lend_searches
  from authenticated;
grant select on public.people_saved_lend_searches
  to authenticated;
drop policy if exists
  "Own people saved lend searches only"
  on public.people_saved_lend_searches;
create policy
  "Own people saved lend searches only"
  on public.people_saved_lend_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_saved_lend_searches')
  then
    alter publication supabase_realtime add table
      public.people_saved_lend_searches;
  end if;
end $$;

create or replace function
  public.people_saved_lend_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_saved_lend_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_saved_lend_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_saved_lend_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_lend_borrow_enabled();
$$;
revoke all on function
  public.people_saved_lend_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are lend &
-- borrow posts exactly as the board lets
-- you see them: title, category, kind,
-- status and poster @username. Own posts
-- in any status; other people's active
-- posts only, active discoverable
-- profile, blocked excluded both ways.
-- Condition notes, notes, dates and loan
-- details are never in the payload. None
-- while off or while the board is off.
create or replace function
  public.my_people_saved_lend_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .people_saved_lend_searches_enabled();
  v_parent boolean := public
    .people_saved_lend_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_saved_lend_searches_views');
    perform public.bump_daily_stat(
      'people_saved_lend_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'kind', s.kind,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', p.title,
                  'category', p.category,
                  'kind', p.kind,
                  'status', p.status,
                  'posterUsername',
                    coalesce(op.username, ''))
                order by p.created_at desc, p.id)
              from public.people_lend_borrow_posts p
              join public.user_profiles op
                on op.id = p.owner_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (p.owner_id = v_me
                  or (p.status = 'active'
                      and op.is_active = true
                      and op.is_discoverable = true
                      and op.username is not null
                      and not exists (
                        select 1
                        from public.user_blocks b
                        where (b.blocker_id = v_me
                               and b.blocked_id =
                                 p.owner_id)
                           or (b.blocker_id =
                                 p.owner_id
                               and b.blocked_id =
                                 v_me))))
                and (s.category = ''
                  or p.category = s.category)
                and (s.kind = '' or p.kind = s.kind)
                and (s.status = ''
                  or p.status = s.status)
                and (lower(p.title) like
                      '%' || k.kw || '%'
                  or lower(p.category) like
                      '%' || k.kw || '%'
                  or lower(coalesce(op.username, ''))
                    like '%' || k.kw || '%'
                  or lower(p.status) like
                      '%' || k.kw || '%'
                  or lower(case p.status
                       when 'active' then 'Active'
                       when 'closed' then 'Closed'
                       else p.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_saved_lend_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_saved_lend_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_saved_lend_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Category, kind and status are central
-- lend & borrow values (or empty for any).
create or replace function
  public.save_people_saved_lend_search(
    p_id uuid,
    p_keyword text,
    p_category text,
    p_kind text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_kind text := btrim(coalesce(p_kind, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_saved_lend_searches_enabled()
      or not public
        .people_saved_lend_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'Books & notes',
        'Calculator', 'Charger & cables',
        'Sports gear', 'Music gear', 'Tools',
        'Board games', 'Other')
      or v_kind not in ('', 'lend', 'borrow')
      or v_status not in ('', 'active', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_saved_lend_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.people_saved_lend_searches (
        user_id, keyword, category, kind, status)
    values (v_me, v_keyword, v_category, v_kind,
      v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_saved_lend_searches_added');
    perform public.bump_daily_stat(
      'people_saved_lend_searches_added');
  else
    update public.people_saved_lend_searches
    set keyword = v_keyword,
        category = v_category,
        kind = v_kind,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_saved_lend_searches_edited');
    perform public.bump_daily_stat(
      'people_saved_lend_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_saved_lend_search(
    uuid, text, text, text, text)
  from public, anon;
grant execute on function
  public.save_people_saved_lend_search(
    uuid, text, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_saved_lend_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_saved_lend_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_lend_searches_deleted');
  perform public.bump_daily_stat(
    'people_saved_lend_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_saved_lend_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_saved_lend_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_saved_lend_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedLendSearchesNow',
      (select count(*)
        from public.people_saved_lend_searches),
    'peopleSavedLendSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_saved_lend_searches),
    'peopleSavedLendSearchesAdded',
      public.lifetime_stat(
        'people_saved_lend_searches_added'),
    'peopleSavedLendSearchesAddedToday',
      public.daily_stat(
        'people_saved_lend_searches_added'),
    'peopleSavedLendSearchesEdited',
      public.lifetime_stat(
        'people_saved_lend_searches_edited'),
    'peopleSavedLendSearchesDeleted',
      public.lifetime_stat(
        'people_saved_lend_searches_deleted'),
    'peopleSavedLendSearchViews',
      public.lifetime_stat(
        'people_saved_lend_searches_views'),
    'peopleSavedLendSearchViewsToday',
      public.daily_stat(
        'people_saved_lend_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_saved_lend_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_lend_search_stats()
  to authenticated;

create or replace function
  public
    .academics_note_review_saved_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .academics_note_review_saved_searches_enabled()
    and public
      .academics_note_review_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_note_review_saved_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .academics_note_review_saved_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved note-review searches read gains
-- the status filter toggle state (v703
-- SMALL); otherwise the v702 read is
-- unchanged.
create or replace function
  public.my_academics_note_review_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_note_review_saved_searches_enabled();
  v_parent boolean := public
    .academics_note_review_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_note_review_saved_searches_views');
    perform public.bump_daily_stat(
      'academics_note_review_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .academics_note_review_saved_search_status_filter_enabled(),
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
                  'subject', n.subject,
                  'title', n.title,
                  'username', coalesce(
                    case when n.submitter_id = v_me
                      then rp.username
                      else sp.username end, ''),
                  'status', n.status)
                order by n.updated_at desc,
                  n.created_at desc, n.id)
              from public.academics_note_reviews n
              join public.user_profiles sp
                on sp.id = n.submitter_id
              left join public.user_profiles rp
                on rp.id = n.reviewer_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(btrim(s.subject)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as subj) k
              where (n.submitter_id = v_me
                  or n.reviewer_id = v_me)
                and not exists (
                  select 1
                  from public.user_blocks b
                  where n.reviewer_id is not null
                    and ((b.blocker_id = v_me
                          and b.blocked_id =
                            case
                              when n.submitter_id = v_me
                                then n.reviewer_id
                              else n.submitter_id end)
                      or (b.blocked_id = v_me
                          and b.blocker_id =
                            case
                              when n.submitter_id = v_me
                                then n.reviewer_id
                              else n.submitter_id end)))
                and (s.status = ''
                  or n.status = s.status)
                and (s.subject = ''
                  or lower(n.subject) like
                    '%' || k.subj || '%')
                and (lower(n.subject) like
                      '%' || k.kw || '%'
                  or lower(n.title) like
                      '%' || k.kw || '%'
                  or lower(coalesce(
                      case when n.submitter_id = v_me
                        then rp.username
                        else sp.username end, ''))
                    like '%' || k.kw || '%'
                  or lower(n.status) like
                      '%' || k.kw || '%'
                  or lower(case n.status
                       when 'open'
                         then 'Open to volunteers'
                       when 'requested'
                         then 'Review requested'
                       when 'accepted'
                         then 'In review'
                       when 'declined'
                         then 'Declined'
                       when 'reviewed'
                         then 'Reviewed'
                       when 'changes'
                         then 'Changes suggested'
                       when 'resolved'
                         then 'Resolved'
                       else n.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_note_review_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_note_review_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_note_review_saved_searches(boolean)
  to authenticated;

-- Count a status-filter use; never
-- which status.
create or replace function
  public
    .record_academics_note_review_saved_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_note_review_saved_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_note_review_saved_search_status_filter_uses');
  perform public.bump_daily_stat(
    'academics_note_review_saved_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_academics_note_review_saved_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_academics_note_review_saved_search_status_filter()
  to authenticated;

create or replace function
  public
    .admin_academics_note_review_saved_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsNoteReviewSavedSearchStatusFilterUses',
      public.lifetime_stat(
        'academics_note_review_saved_search_status_filter_uses'),
    'academicsNoteReviewSavedSearchStatusFilterUsesToday',
      public.daily_stat(
        'academics_note_review_saved_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_academics_note_review_saved_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_academics_note_review_saved_search_status_filter_stats()
  to authenticated;
