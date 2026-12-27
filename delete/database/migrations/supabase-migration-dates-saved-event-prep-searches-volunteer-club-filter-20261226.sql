-- Dates saved event-prep searches (v705
-- BIG) + Clubs saved volunteer search
-- club filter (v705 SMALL). Saved
-- event-prep searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional status
-- from the central Event prep status
-- list: open, closed or completed, the
-- same derived status the panel shows);
-- the line naming event preps they
-- belong to (title, date and status as
-- Event prep shows them; keyword
-- matches title or status; a chosen
-- status restricts) is worked out on
-- open on the server for accepted
-- members only. Tasks, comments and
-- the member list are never in the
-- payload. Nothing about a match is
-- stored and no reminders are sent.
-- Club filter: plain All plus each
-- central club present in your own
-- saved volunteer searches (any-club
-- searches only under All), central
-- CLUBS order, composing with the
-- own-search text. Only a count of uses
-- is recorded, never which club.
-- Lifetime counters only grow. Bounds
-- mirror DATES.savedEventPrepSearches,
-- DATES.eventPrep, CLUBS.items and
-- CLUBS.savedVolunteerSearches
-- .clubFilter.

insert into public.site_settings (key, value) values
  ('dates_saved_event_prep_searches_enabled', 'true'),
  ('clubs_saved_volunteer_searches_club_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('dates_saved_event_prep_searches_added', 0),
  ('dates_saved_event_prep_searches_edited', 0),
  ('dates_saved_event_prep_searches_deleted', 0),
  ('dates_saved_event_prep_searches_views', 0),
  ('clubs_saved_volunteer_search_club_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.dates_saved_event_prep_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'closed',
      'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  dates_saved_event_prep_searches_user_idx
  on public.dates_saved_event_prep_searches
  (user_id, created_at desc);

alter table public.dates_saved_event_prep_searches
  enable row level security;
revoke all on public.dates_saved_event_prep_searches
  from public, anon;
revoke all on public.dates_saved_event_prep_searches
  from authenticated;
grant select on public.dates_saved_event_prep_searches
  to authenticated;
drop policy if exists
  "Own dates saved event prep searches only"
  on public.dates_saved_event_prep_searches;
create policy
  "Own dates saved event prep searches only"
  on public.dates_saved_event_prep_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'dates_saved_event_prep_searches')
  then
    alter publication supabase_realtime add table
      public.dates_saved_event_prep_searches;
  end if;
end $$;

create or replace function
  public.dates_saved_event_prep_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'dates_saved_event_prep_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.dates_saved_event_prep_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.dates_saved_event_prep_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_event_prep_enabled();
$$;
revoke all on function
  public.dates_saved_event_prep_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are event
-- preps you belong to as an accepted
-- member: title, date and the derived
-- status Event prep shows (completed =
-- every task done, closed = closed
-- before that, open = still open).
-- Tasks, comments and members are
-- never in the payload. None while off
-- or while Event prep is off.
create or replace function
  public.my_dates_saved_event_prep_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .dates_saved_event_prep_searches_enabled();
  v_parent boolean := public
    .dates_saved_event_prep_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'dates_saved_event_prep_searches_views');
    perform public.bump_daily_stat(
      'dates_saved_event_prep_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', t.title,
                  'date', t.event_date,
                  'status', d.st)
                order by t.event_date, t.title)
              from public.dates_event_preps t
              join public.dates_event_prep_members mine
                on mine.prep_id = t.id
               and mine.user_id = v_me
               and mine.status = 'accepted'
              cross join lateral (select case
                when exists (select 1
                    from public.dates_event_prep_tasks k
                    where k.prep_id = t.id)
                  and not exists (select 1
                    from public.dates_event_prep_tasks k
                    where k.prep_id = t.id
                      and k.status <> 'done')
                  then 'completed'
                when t.status <> 'open' then 'closed'
                else 'open' end as st) d
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.status = '' or d.st = s.status)
                and (lower(t.title) like
                      '%' || k.kw || '%'
                  or lower(d.st) like
                      '%' || k.kw || '%'
                  or lower(case d.st
                       when 'open' then 'Open'
                       when 'closed' then 'Closed'
                       when 'completed' then 'Completed'
                       else '' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.dates_saved_event_prep_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_dates_saved_event_prep_searches(boolean)
  from public, anon;
grant execute on function
  public.my_dates_saved_event_prep_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Status is a central Event prep value
-- (or empty for any).
create or replace function
  public.save_dates_saved_event_prep_search(
    p_id uuid,
    p_keyword text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.dates_saved_event_prep_searches_enabled()
      or not public
        .dates_saved_event_prep_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'open', 'closed',
        'completed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.dates_saved_event_prep_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.dates_saved_event_prep_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'dates_saved_event_prep_searches_added');
    perform public.bump_daily_stat(
      'dates_saved_event_prep_searches_added');
  else
    update public.dates_saved_event_prep_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'dates_saved_event_prep_searches_edited');
    perform public.bump_daily_stat(
      'dates_saved_event_prep_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_dates_saved_event_prep_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_dates_saved_event_prep_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_dates_saved_event_prep_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.dates_saved_event_prep_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_event_prep_searches_deleted');
  perform public.bump_daily_stat(
    'dates_saved_event_prep_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_dates_saved_event_prep_search(uuid)
  from public, anon;
grant execute on function
  public.delete_dates_saved_event_prep_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_dates_saved_event_prep_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedEventPrepSearchesNow',
      (select count(*)
        from public.dates_saved_event_prep_searches),
    'datesSavedEventPrepSearchPeopleNow',
      (select count(distinct user_id)
        from public.dates_saved_event_prep_searches),
    'datesSavedEventPrepSearchesAdded',
      public.lifetime_stat(
        'dates_saved_event_prep_searches_added'),
    'datesSavedEventPrepSearchesAddedToday',
      public.daily_stat(
        'dates_saved_event_prep_searches_added'),
    'datesSavedEventPrepSearchesEdited',
      public.lifetime_stat(
        'dates_saved_event_prep_searches_edited'),
    'datesSavedEventPrepSearchesDeleted',
      public.lifetime_stat(
        'dates_saved_event_prep_searches_deleted'),
    'datesSavedEventPrepSearchViews',
      public.lifetime_stat(
        'dates_saved_event_prep_searches_views'),
    'datesSavedEventPrepSearchViewsToday',
      public.daily_stat(
        'dates_saved_event_prep_searches_views'));
end;
$$;
revoke all on function
  public.admin_dates_saved_event_prep_search_stats()
  from public, anon;
grant execute on function
  public.admin_dates_saved_event_prep_search_stats()
  to authenticated;

create or replace function
  public
    .clubs_saved_volunteer_search_club_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.clubs_saved_volunteer_searches_enabled()
    and public
      .clubs_saved_volunteer_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'clubs_saved_volunteer_searches_club_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .clubs_saved_volunteer_search_club_filter_enabled()
  from public, anon, authenticated;

-- Saved volunteer searches read gains
-- the club filter toggle state (v705
-- SMALL); otherwise the v704 read is
-- unchanged.
create or replace function
  public.my_clubs_saved_volunteer_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .clubs_saved_volunteer_searches_enabled();
  v_parent boolean := public
    .clubs_saved_volunteer_searches_parent_enabled();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'clubs_saved_volunteer_searches_views');
    perform public.bump_daily_stat(
      'clubs_saved_volunteer_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'clubFilterEnabled', public
      .clubs_saved_volunteer_search_club_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'clubSlug', s.club_slug,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'title', c.title,
                  'role', sh.role,
                  'clubSlug', c.club_slug,
                  'date', c.event_date,
                  'start', sh.start_time,
                  'end', sh.end_time,
                  'status', coalesce(sg.status, ''),
                  'callStatus', c.status)
                order by c.event_date, sh.start_time,
                  c.title, sh.role)
              from public.club_volunteer_calls c
              join public.club_volunteer_shifts sh
                on sh.call_id = c.id
              left join public.club_volunteer_signups sg
                on sg.shift_id = sh.id
               and sg.user_id = v_me
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (c.organizer_id = v_me
                  or not public.club_volunteer_blocked(
                    c.organizer_id))
                and ((c.status = 'open'
                      and c.event_date >= v_today)
                  or c.organizer_id = v_me
                  or exists (select 1
                    from public.club_volunteer_signups ms
                    join public.club_volunteer_shifts msh
                      on msh.id = ms.shift_id
                    where msh.call_id = c.id
                      and ms.user_id = v_me))
                and (s.club_slug = ''
                  or c.club_slug = s.club_slug)
                and (s.status = ''
                  or sg.status = s.status)
                and (lower(c.title) like
                      '%' || k.kw || '%'
                  or lower(sh.role) like
                      '%' || k.kw || '%'
                  or lower(c.club_slug) like
                      '%' || k.kw || '%'
                  or lower(replace(c.club_slug, '-', ' '))
                      like '%' || k.kw || '%'
                  or lower(coalesce(sg.status, '')) like
                      '%' || k.kw || '%'
                  or lower(case sg.status
                       when 'pending' then 'Waiting'
                       when 'approved' then 'Approved'
                       when 'declined' then 'Declined'
                       when 'withdrawn' then 'Withdrawn'
                       when 'checked_in' then 'Checked in'
                       when 'no_show' then 'No-show'
                       else '' end) like
                    '%' || k.kw || '%'
                  or (c.status = 'closed'
                      and lower('Closed') like
                        '%' || k.kw || '%')))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.clubs_saved_volunteer_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_clubs_saved_volunteer_searches(boolean)
  from public, anon;
grant execute on function
  public.my_clubs_saved_volunteer_searches(boolean)
  to authenticated;

-- Count a club-filter use; never
-- which club.
create or replace function
  public.record_clubs_saved_volunteer_search_club_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .clubs_saved_volunteer_search_club_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'clubs_saved_volunteer_search_club_filter_uses');
  perform public.bump_daily_stat(
    'clubs_saved_volunteer_search_club_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_clubs_saved_volunteer_search_club_filter()
  from public, anon;
grant execute on function
  public.record_clubs_saved_volunteer_search_club_filter()
  to authenticated;

create or replace function
  public
    .admin_clubs_saved_volunteer_search_club_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsSavedVolunteerSearchClubFilterUses',
      public.lifetime_stat(
        'clubs_saved_volunteer_search_club_filter_uses'),
    'clubsSavedVolunteerSearchClubFilterUsesToday',
      public.daily_stat(
        'clubs_saved_volunteer_search_club_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_clubs_saved_volunteer_search_club_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_clubs_saved_volunteer_search_club_filter_stats()
  to authenticated;
