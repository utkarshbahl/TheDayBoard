-- Placements saved referral searches
-- (v692 BIG) + Coding saved pair
-- search status filter (v692 SMALL).
-- Saved referral searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional type
-- and/or status from the central
-- referral lists); the line naming
-- their own referral requests only
-- (company, role, type, status and
-- deadline exactly as the board shows
-- them to the requester; keyword
-- matches company, role or status; a
-- chosen type or status restricts) is
-- worked out on open on the server for
-- requests they posted only. Offers,
-- private notes and links are never in
-- the payload. Nothing about a match
-- is stored and no alerts are sent.
-- Status filter: plain All plus each
-- central status present in your own
-- saved pair searches (any-status
-- searches only under All), central
-- status order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which
-- status. Lifetime counters only
-- grow. Bounds mirror
-- PLACEMENTS.referralRequests,
-- PLACEMENTS.referralRequests
-- .savedSearches, CODING.pairSessions
-- .savedSearches and CODING
-- .pairSessions.savedSearches
-- .statusFilter.

insert into public.site_settings (key, value) values
  ('placements_saved_referral_searches_enabled',
    'true'),
  ('coding_pair_saved_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_saved_referral_searches_added', 0),
  ('placement_saved_referral_searches_edited', 0),
  ('placement_saved_referral_searches_deleted', 0),
  ('placement_saved_referral_searches_views', 0),
  ('coding_pair_saved_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_saved_referral_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  job_type text not null default ''
    check (job_type in ('', 'Internship', 'Full-time',
      'Part-time', 'Contract', 'Other')),
  status text not null default ''
    check (status in ('', 'open', 'accepted',
      'referred', 'completed', 'cancelled',
      'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_saved_referral_searches_user_idx
  on public.placement_saved_referral_searches
  (user_id, created_at desc);

alter table public.placement_saved_referral_searches
  enable row level security;
revoke all on public.placement_saved_referral_searches
  from public, anon;
revoke all on public.placement_saved_referral_searches
  from authenticated;
grant select on public.placement_saved_referral_searches
  to authenticated;
drop policy if exists
  "Own placement saved referral searches only"
  on public.placement_saved_referral_searches;
create policy
  "Own placement saved referral searches only"
  on public.placement_saved_referral_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_saved_referral_searches')
  then
    alter publication supabase_realtime add table
      public.placement_saved_referral_searches;
  end if;
end $$;

create or replace function
  public.placement_saved_referral_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'placements_saved_referral_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placement_saved_referral_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.placement_saved_referral_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placement_referral_requests_enabled();
$$;
revoke all on function
  public.placement_saved_referral_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- referral requests only, exactly as the
-- board shows them to you: company, role,
-- type, status and deadline (expired as
-- the board works it out). Offers,
-- private notes and links are never in
-- the payload. None while off or while
-- referral requests are off.
create or replace function
  public.my_placement_saved_referral_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .placement_saved_referral_searches_enabled();
  v_parent boolean := public
    .placement_saved_referral_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_referral_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_referral_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'type', s.job_type,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'company', r.company,
                  'role', r.role,
                  'type', r.job_type,
                  'status', r.status,
                  'deadline', r.deadline,
                  'expired', r.status = 'open'
                    and r.deadline < (now() at time zone
                      'Asia/Kolkata')::date)
                order by r.deadline desc,
                  r.created_at desc, r.id)
              from public.placement_referral_requests r
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where r.requester_id = v_me
                and (s.job_type = ''
                  or r.job_type = s.job_type)
                and (s.status = ''
                  or r.status = s.status)
                and (lower(r.company) like
                      '%' || k.kw || '%'
                  or lower(r.role) like
                      '%' || k.kw || '%'
                  or lower(r.status) like
                      '%' || k.kw || '%'
                  or lower(case r.status
                       when 'open' then 'Open'
                       when 'accepted'
                         then 'Referrer accepted'
                       when 'referred'
                         then 'Referred'
                       when 'completed'
                         then 'Completed'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'closed' then 'Closed'
                       else r.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_referral_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_referral_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_referral_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Type and status are central referral
-- values (or empty for any).
create or replace function
  public.save_placement_saved_referral_search(
    p_id uuid,
    p_keyword text,
    p_type text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_type text := btrim(coalesce(p_type, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .placement_saved_referral_searches_enabled()
      or not public
        .placement_saved_referral_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_type not in ('', 'Internship', 'Full-time',
        'Part-time', 'Contract', 'Other')
      or v_status not in ('', 'open', 'accepted',
        'referred', 'completed', 'cancelled',
        'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.placement_saved_referral_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.placement_saved_referral_searches (
        user_id, keyword, job_type, status)
    values (v_me, v_keyword, v_type, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_saved_referral_searches_added');
    perform public.bump_daily_stat(
      'placement_saved_referral_searches_added');
  else
    update public.placement_saved_referral_searches
    set keyword = v_keyword,
        job_type = v_type,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'placement_saved_referral_searches_edited');
    perform public.bump_daily_stat(
      'placement_saved_referral_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_saved_referral_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_placement_saved_referral_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_placement_saved_referral_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.placement_saved_referral_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_referral_searches_deleted');
  perform public.bump_daily_stat(
    'placement_saved_referral_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_saved_referral_search(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_saved_referral_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_placement_saved_referral_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedReferralSearchesNow',
      (select count(*)
        from public.placement_saved_referral_searches),
    'placementSavedReferralSearchPeopleNow',
      (select count(distinct user_id)
        from public.placement_saved_referral_searches),
    'placementSavedReferralSearchesAdded',
      public.lifetime_stat(
        'placement_saved_referral_searches_added'),
    'placementSavedReferralSearchesAddedToday',
      public.daily_stat(
        'placement_saved_referral_searches_added'),
    'placementSavedReferralSearchesEdited',
      public.lifetime_stat(
        'placement_saved_referral_searches_edited'),
    'placementSavedReferralSearchesDeleted',
      public.lifetime_stat(
        'placement_saved_referral_searches_deleted'),
    'placementSavedReferralSearchViews',
      public.lifetime_stat(
        'placement_saved_referral_searches_views'),
    'placementSavedReferralSearchViewsToday',
      public.daily_stat(
        'placement_saved_referral_searches_views'));
end;
$$;
revoke all on function
  public.admin_placement_saved_referral_search_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_referral_search_stats()
  to authenticated;

create or replace function
  public.coding_pair_saved_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .coding_pair_saved_searches_enabled()
    and public
      .coding_pair_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'coding_pair_saved_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.coding_pair_saved_search_status_filter_enabled()
  from public, anon, authenticated;

-- Coding saved pair searches read
-- gains the status filter toggle
-- state (v692 SMALL); otherwise the
-- v691 read is unchanged.
create or replace function
  public.my_coding_pair_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .coding_pair_saved_searches_enabled();
  v_parent boolean := public
    .coding_pair_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'coding_pair_saved_searches_views');
    perform public.bump_daily_stat(
      'coding_pair_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .coding_pair_saved_search_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'topic', s.topic,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', coalesce(
                    case when d.requester_id = v_me
                      then pp.username
                      else rp.username end, ''),
                  'topic', d.topic,
                  'at', case
                    when d.status = 'rescheduled'
                        and d.scheduled_at is not null
                      then d.scheduled_at
                    when d.status in
                        ('accepted', 'completed')
                        and d.scheduled_at is not null
                      then d.scheduled_at
                    else d.preferred_at end,
                  'atKind', case
                    when d.status = 'rescheduled'
                        and d.scheduled_at is not null
                      then 'rescheduled'
                    when d.status in
                        ('accepted', 'completed')
                        and d.scheduled_at is not null
                      then 'agreed'
                    else 'preferred' end,
                  'durationMinutes',
                    d.duration_minutes,
                  'status', d.status)
                order by coalesce(d.scheduled_at,
                    d.preferred_at) desc,
                  d.created_at desc, d.id)
              from public.coding_pair_sessions d
              join public.user_profiles rp
                on rp.id = d.requester_id
              join public.user_profiles pp
                on pp.id = d.partner_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(btrim(s.topic)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as top) k
              where (d.requester_id = v_me
                  or d.partner_id = v_me)
                and (s.status = ''
                  or d.status = s.status)
                and (s.topic = ''
                  or lower(d.topic) like
                    '%' || k.top || '%')
                and (lower(d.topic) like
                      '%' || k.kw || '%'
                  or lower(coalesce(
                      case when d.requester_id = v_me
                        then pp.username
                        else rp.username end, ''))
                    like '%' || k.kw || '%'
                  or lower(d.status) like
                      '%' || k.kw || '%'
                  or lower(case d.status
                       when 'requested'
                         then 'Waiting for partner'
                       when 'accepted'
                         then 'Accepted'
                       when 'declined'
                         then 'Declined'
                       when 'rescheduled'
                         then 'New time proposed'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'completed'
                         then 'Completed'
                       else d.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.coding_pair_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_coding_pair_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_coding_pair_saved_searches(boolean)
  to authenticated;

-- Count a status-filter use; never
-- which status.
create or replace function
  public.record_coding_pair_saved_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .coding_pair_saved_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'coding_pair_saved_search_status_filter_uses');
  perform public.bump_daily_stat(
    'coding_pair_saved_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_coding_pair_saved_search_status_filter()
  from public, anon;
grant execute on function
  public.record_coding_pair_saved_search_status_filter()
  to authenticated;

create or replace function
  public.admin_coding_pair_saved_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingPairSavedSearchStatusFilterUses',
      public.lifetime_stat(
        'coding_pair_saved_search_status_filter_uses'),
    'codingPairSavedSearchStatusFilterUsesToday',
      public.daily_stat(
        'coding_pair_saved_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_coding_pair_saved_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_coding_pair_saved_search_status_filter_stats()
  to authenticated;
