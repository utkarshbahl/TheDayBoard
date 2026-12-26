-- People saved help searches (v697 BIG)
-- + Placements saved mock-interview
-- search status filter (v697 SMALL).
-- Saved help searches: a signed-in person
-- keeps their own searches only (a keyword
-- plus an optional category and/or status
-- from the central help board lists); the
-- line naming help requests exactly as the
-- board lets them see them (title,
-- category, status and the poster
-- @username as the board shows them;
-- keyword matches title, category,
-- @username or status; a chosen category
-- or status restricts) is worked out on
-- open on the server reusing board
-- visibility: my own requests in any
-- status, requests I help with or offered
-- on, and open requests from active,
-- discoverable signed-in people, with
-- blocked people excluded. Details, place,
-- offers, cancel reasons and private
-- notes are never in the payload. Nothing
-- about a match is stored and no alerts
-- are sent. Status filter: plain All plus
-- each central status present in your own
-- saved mock-interview searches
-- (any-status searches only under All),
-- central status order, composing with the
-- own-search text. Only a count of uses is
-- recorded, never which status. Lifetime
-- counters only grow. Bounds mirror
-- PEOPLE.helpBoard, PEOPLE.helpBoard
-- .savedSearches, PLACEMENTS
-- .mockInterview.savedSearches and
-- PLACEMENTS.mockInterview.savedSearches
-- .statusFilter.

insert into public.site_settings (key, value) values
  ('people_saved_help_searches_enabled', 'true'),
  ('placements_saved_mock_interview_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_saved_help_searches_added', 0),
  ('people_saved_help_searches_edited', 0),
  ('people_saved_help_searches_deleted', 0),
  ('people_saved_help_searches_views', 0),
  ('placement_saved_mock_interview_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_saved_help_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'Study help', 'Tech help',
      'Moving & carrying', 'Event help', 'Errands',
      'Repairs & setup', 'Sports & games', 'Other')),
  status text not null default ''
    check (status in ('', 'open', 'accepted',
      'done_marked', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_saved_help_searches_user_idx
  on public.people_saved_help_searches
  (user_id, created_at desc);

alter table public.people_saved_help_searches
  enable row level security;
revoke all on public.people_saved_help_searches
  from public, anon;
revoke all on public.people_saved_help_searches
  from authenticated;
grant select on public.people_saved_help_searches
  to authenticated;
drop policy if exists
  "Own people saved help searches only"
  on public.people_saved_help_searches;
create policy
  "Own people saved help searches only"
  on public.people_saved_help_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_saved_help_searches')
  then
    alter publication supabase_realtime add table
      public.people_saved_help_searches;
  end if;
end $$;

create or replace function
  public.people_saved_help_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_saved_help_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_saved_help_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_saved_help_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_help_board_enabled();
$$;
revoke all on function
  public.people_saved_help_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are help
-- requests exactly as the board lets you
-- see them: title, category, status and
-- the poster @username. Details, place,
-- offers, cancel reasons and private
-- notes are never in the payload, and
-- blocked people are excluded. None while
-- off or while the help board is off.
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

-- Add or edit your own saved search.
-- Category and status are central help
-- board values (or empty for any).
create or replace function
  public.save_people_saved_help_search(
    p_id uuid,
    p_keyword text,
    p_category text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.people_saved_help_searches_enabled()
      or not public
        .people_saved_help_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'Study help',
        'Tech help', 'Moving & carrying',
        'Event help', 'Errands',
        'Repairs & setup', 'Sports & games', 'Other')
      or v_status not in ('', 'open', 'accepted',
        'done_marked', 'completed', 'cancelled') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_saved_help_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.people_saved_help_searches (
        user_id, keyword, category, status)
    values (v_me, v_keyword, v_category, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_saved_help_searches_added');
    perform public.bump_daily_stat(
      'people_saved_help_searches_added');
  else
    update public.people_saved_help_searches
    set keyword = v_keyword,
        category = v_category,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_saved_help_searches_edited');
    perform public.bump_daily_stat(
      'people_saved_help_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_saved_help_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_people_saved_help_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_saved_help_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_saved_help_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_saved_help_searches_deleted');
  perform public.bump_daily_stat(
    'people_saved_help_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_saved_help_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_saved_help_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_saved_help_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSavedHelpSearchesNow',
      (select count(*)
        from public.people_saved_help_searches),
    'peopleSavedHelpSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_saved_help_searches),
    'peopleSavedHelpSearchesAdded',
      public.lifetime_stat(
        'people_saved_help_searches_added'),
    'peopleSavedHelpSearchesAddedToday',
      public.daily_stat(
        'people_saved_help_searches_added'),
    'peopleSavedHelpSearchesEdited',
      public.lifetime_stat(
        'people_saved_help_searches_edited'),
    'peopleSavedHelpSearchesDeleted',
      public.lifetime_stat(
        'people_saved_help_searches_deleted'),
    'peopleSavedHelpSearchViews',
      public.lifetime_stat(
        'people_saved_help_searches_views'),
    'peopleSavedHelpSearchViewsToday',
      public.daily_stat(
        'people_saved_help_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_saved_help_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_saved_help_search_stats()
  to authenticated;

create or replace function
  public.placement_saved_mock_interview_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .placement_saved_mock_interview_searches_enabled()
    and public
      .placement_saved_mock_interview_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'placements_saved_mock_interview_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.placement_saved_mock_interview_search_status_filter_enabled()
  from public, anon, authenticated;

-- Placements saved mock-interview searches
-- read gains the status filter toggle
-- state (v697 SMALL); otherwise the v696
-- read is unchanged.
create or replace function
  public.my_placement_saved_mock_interview_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placement_saved_mock_interview_searches_enabled();
  v_parent boolean := public
    .placement_saved_mock_interview_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_mock_interview_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_mock_interview_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .placement_saved_mock_interview_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'partnerUsername', coalesce((
                    select p.username
                    from public.user_profiles p
                    where p.id = case
                      when i.requester_id = v_me
                        then i.invitee_id
                      else i.requester_id end), ''),
                  'company', i.company,
                  'topic', i.topic,
                  'preferredAt', i.preferred_at,
                  'status', i.status)
                order by i.created_at desc, i.id)
              from public.placement_mock_interviews i
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@+', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (i.requester_id = v_me
                  or i.invitee_id = v_me)
                and (s.status = ''
                  or i.status = s.status)
                and (lower(i.company) like
                      '%' || k.kw || '%'
                  or lower(i.topic) like
                      '%' || k.kw || '%'
                  or lower(coalesce((
                      select p.username
                      from public.user_profiles p
                      where p.id = case
                        when i.requester_id = v_me
                          then i.invitee_id
                        else i.requester_id end),
                      '')) like
                    '%' || k.kw || '%'
                  or lower(i.status) like
                      '%' || k.kw || '%'
                  or lower(case i.status
                       when 'requested'
                         then 'Waiting for reply'
                       when 'accepted'
                         then 'Accepted'
                       when 'declined'
                         then 'Declined'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       else i.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_mock_interview_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_mock_interview_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_mock_interview_searches(boolean)
  to authenticated;

-- Count a status-filter use; never which status.
create or replace function
  public.record_placement_saved_mock_interview_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .placement_saved_mock_interview_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_mock_interview_search_status_filter_uses');
  perform public.bump_daily_stat(
    'placement_saved_mock_interview_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_placement_saved_mock_interview_search_status_filter()
  from public, anon;
grant execute on function
  public.record_placement_saved_mock_interview_search_status_filter()
  to authenticated;

create or replace function
  public.admin_placement_saved_mock_interview_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedMockInterviewSearchStatusFilterUses',
      public.lifetime_stat(
        'placement_saved_mock_interview_search_status_filter_uses'),
    'placementSavedMockInterviewSearchStatusFilterUsesToday',
      public.daily_stat(
        'placement_saved_mock_interview_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_placement_saved_mock_interview_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_mock_interview_search_status_filter_stats()
  to authenticated;
