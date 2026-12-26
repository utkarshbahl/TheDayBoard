-- Coding saved pair searches
-- (v691 BIG) + Academics saved doubt
-- search status filter (v691 SMALL).
-- Saved pair searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional topic in
-- their own words, as pair sessions
-- use, and/or an optional status from
-- the central pair status labels); the
-- line naming their own pair sessions
-- only (the other person as @username,
-- topic, the date and time and status
-- exactly as the pair UI shows them;
-- keyword matches @username, topic or
-- status; a chosen topic or status
-- restricts) is worked out on open on
-- the server for sessions they take
-- part in only. Private takeaways,
-- shared notes and checklists are
-- never in the payload. Nothing about
-- a match is stored and no alerts are
-- sent. Status filter: plain All plus
-- each central status present in your
-- own saved doubt searches (any-status
-- searches only under All), central
-- status order, composing with the
-- own-search text. Only a count of
-- uses is recorded, never which
-- status. Lifetime counters only
-- grow. Bounds mirror
-- CODING.pairSessions,
-- CODING.pairSessions.savedSearches,
-- ACADEMICS.doubtSessions.savedSearches
-- and ACADEMICS.doubtSessions
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('coding_pair_saved_searches_enabled',
    'true'),
  ('academics_doubt_saved_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('coding_pair_saved_searches_added', 0),
  ('coding_pair_saved_searches_edited', 0),
  ('coding_pair_saved_searches_deleted', 0),
  ('coding_pair_saved_searches_views', 0),
  ('academics_doubt_saved_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.coding_pair_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  topic text not null default ''
    check (char_length(btrim(topic)) <= 120),
  status text not null default ''
    check (status in ('', 'requested', 'accepted',
      'declined', 'rescheduled', 'cancelled',
      'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  coding_pair_saved_searches_user_idx
  on public.coding_pair_saved_searches
  (user_id, created_at desc);

alter table public.coding_pair_saved_searches
  enable row level security;
revoke all on public.coding_pair_saved_searches
  from public, anon;
revoke all on public.coding_pair_saved_searches
  from authenticated;
grant select on public.coding_pair_saved_searches
  to authenticated;
drop policy if exists
  "Own coding pair saved searches only"
  on public.coding_pair_saved_searches;
create policy
  "Own coding pair saved searches only"
  on public.coding_pair_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'coding_pair_saved_searches')
  then
    alter publication supabase_realtime add table
      public.coding_pair_saved_searches;
  end if;
end $$;

create or replace function
  public.coding_pair_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'coding_pair_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.coding_pair_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.coding_pair_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.coding_pair_sessions_enabled();
$$;
revoke all on function
  public.coding_pair_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are your own
-- pair sessions only, as requester or
-- partner, exactly as the pair UI shows
-- them: the other person as @username,
-- topic, the preferred, agreed or
-- rescheduled date and time the UI
-- shows, duration and status. Private
-- takeaways, shared notes and
-- checklists are never in the payload.
-- None while off or while pair
-- sessions are off.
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

-- Add or edit your own saved search.
-- Topic is your own words (or empty
-- for any) and status a central pair
-- status (or empty for any).
create or replace function
  public.save_coding_pair_saved_search(
    p_id uuid,
    p_keyword text,
    p_topic text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_topic text := btrim(coalesce(p_topic, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .coding_pair_saved_searches_enabled()
      or not public
        .coding_pair_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or char_length(v_topic) > 120
      or v_status not in ('', 'requested', 'accepted',
        'declined', 'rescheduled', 'cancelled',
        'completed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.coding_pair_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.coding_pair_saved_searches (
        user_id, keyword, topic, status)
    values (v_me, v_keyword, v_topic, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'coding_pair_saved_searches_added');
    perform public.bump_daily_stat(
      'coding_pair_saved_searches_added');
  else
    update public.coding_pair_saved_searches
    set keyword = v_keyword,
        topic = v_topic,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'coding_pair_saved_searches_edited');
    perform public.bump_daily_stat(
      'coding_pair_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_coding_pair_saved_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_coding_pair_saved_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_coding_pair_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.coding_pair_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'coding_pair_saved_searches_deleted');
  perform public.bump_daily_stat(
    'coding_pair_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_coding_pair_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_coding_pair_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_coding_pair_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingPairSavedSearchesNow',
      (select count(*)
        from public.coding_pair_saved_searches),
    'codingPairSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.coding_pair_saved_searches),
    'codingPairSavedSearchesAdded',
      public.lifetime_stat(
        'coding_pair_saved_searches_added'),
    'codingPairSavedSearchesAddedToday',
      public.daily_stat(
        'coding_pair_saved_searches_added'),
    'codingPairSavedSearchesEdited',
      public.lifetime_stat(
        'coding_pair_saved_searches_edited'),
    'codingPairSavedSearchesDeleted',
      public.lifetime_stat(
        'coding_pair_saved_searches_deleted'),
    'codingPairSavedSearchViews',
      public.lifetime_stat(
        'coding_pair_saved_searches_views'),
    'codingPairSavedSearchViewsToday',
      public.daily_stat(
        'coding_pair_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_coding_pair_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_coding_pair_saved_search_stats()
  to authenticated;

create or replace function
  public.academics_doubt_saved_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .academics_doubt_saved_searches_enabled()
    and public
      .academics_doubt_saved_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_doubt_saved_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_doubt_saved_search_status_filter_enabled()
  from public, anon, authenticated;

-- Academics saved doubt searches read
-- gains the status filter toggle
-- state (v691 SMALL); otherwise the
-- v690 read is unchanged.
create or replace function
  public.my_academics_doubt_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .academics_doubt_saved_searches_enabled();
  v_parent boolean := public
    .academics_doubt_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_doubt_saved_searches_views');
    perform public.bump_daily_stat(
      'academics_doubt_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .academics_doubt_saved_search_status_filter_enabled(),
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
                  'subject', d.subject,
                  'role', case
                    when d.learner_id = v_me
                      then 'helper'
                    else 'requester' end,
                  'username', coalesce(
                    case when d.learner_id = v_me
                      then hp.username
                      else lp.username end, ''),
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
                  'status', d.status)
                order by coalesce(d.scheduled_at,
                    d.preferred_at) desc,
                  d.created_at desc, d.id)
              from public.academics_doubt_sessions d
              join public.user_profiles lp
                on lp.id = d.learner_id
              join public.user_profiles hp
                on hp.id = d.helper_id
              cross join lateral (select
                replace(replace(replace(
                  regexp_replace(
                    lower(btrim(s.keyword)),
                    '^@', ''),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw,
                replace(replace(replace(
                  lower(btrim(s.subject)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as subj) k
              where (d.learner_id = v_me
                  or d.helper_id = v_me)
                and (s.status = ''
                  or d.status = s.status)
                and (s.subject = ''
                  or lower(d.subject) like
                    '%' || k.subj || '%')
                and (lower(d.subject) like
                      '%' || k.kw || '%'
                  or lower(coalesce(
                      case when d.learner_id = v_me
                        then hp.username
                        else lp.username end, ''))
                    like '%' || k.kw || '%'
                  or lower(d.status) like
                      '%' || k.kw || '%'
                  or lower(case d.status
                       when 'requested'
                         then 'Requested'
                       when 'accepted'
                         then 'Accepted'
                       when 'declined'
                         then 'Declined'
                       when 'rescheduled'
                         then 'Rescheduled'
                       when 'cancelled'
                         then 'Cancelled'
                       when 'completed'
                         then 'Completed'
                       else d.status end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_doubt_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_doubt_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_doubt_saved_searches(boolean)
  to authenticated;

-- Count a status-filter use; never
-- which status.
create or replace function
  public.record_academics_doubt_saved_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_doubt_saved_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_doubt_saved_search_status_filter_uses');
  perform public.bump_daily_stat(
    'academics_doubt_saved_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_doubt_saved_search_status_filter()
  from public, anon;
grant execute on function
  public.record_academics_doubt_saved_search_status_filter()
  to authenticated;

create or replace function
  public.admin_academics_doubt_saved_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsDoubtSavedSearchStatusFilterUses',
      public.lifetime_stat(
        'academics_doubt_saved_search_status_filter_uses'),
    'academicsDoubtSavedSearchStatusFilterUsesToday',
      public.daily_stat(
        'academics_doubt_saved_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_doubt_saved_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_doubt_saved_search_status_filter_stats()
  to authenticated;
