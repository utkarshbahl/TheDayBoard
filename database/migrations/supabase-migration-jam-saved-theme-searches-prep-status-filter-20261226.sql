-- Jam saved theme searches (v706 BIG) +
-- Dates saved event-prep search status
-- filter (v706 SMALL). Saved theme
-- searches: a signed-in person keeps
-- their own searches only (a keyword
-- plus an optional preset/custom scope,
-- as Theme session defines them, and an
-- optional open/closed status, as the
-- next-theme vote defines them; a live
-- room theme is open); the line naming
-- themes from rooms and next-theme
-- votes they took part in (theme, scope,
-- status and the room host @username;
-- keyword matches theme or status; a
-- chosen scope/status restricts) is
-- worked out on open on the server for
-- participants only. Member lists and
-- vote counts are never in the payload.
-- Nothing about a match is stored and
-- no alerts are sent. Status filter:
-- plain All plus each central status
-- present in your own saved event-prep
-- searches (any-status searches only
-- under All), central order, composing
-- with the own-search text. Only a
-- count of uses is recorded, never
-- which status. Lifetime counters only
-- grow. Bounds mirror
-- LISTENING.savedThemeSearches,
-- LISTENING.themeSession and
-- DATES.savedEventPrepSearches
-- .statusFilter.

insert into public.site_settings (key, value) values
  ('jam_saved_theme_searches_enabled', 'true'),
  ('dates_saved_event_prep_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('jam_saved_theme_searches_added', 0),
  ('jam_saved_theme_searches_edited', 0),
  ('jam_saved_theme_searches_deleted', 0),
  ('jam_saved_theme_searches_views', 0),
  ('dates_saved_event_prep_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.jam_saved_theme_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default ''
    check (scope in ('', 'preset', 'custom')),
  status text not null default ''
    check (status in ('', 'open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  jam_saved_theme_searches_user_idx
  on public.jam_saved_theme_searches
  (user_id, created_at desc);

alter table public.jam_saved_theme_searches
  enable row level security;
revoke all on public.jam_saved_theme_searches
  from public, anon;
revoke all on public.jam_saved_theme_searches
  from authenticated;
grant select on public.jam_saved_theme_searches
  to authenticated;
drop policy if exists
  "Own jam saved theme searches only"
  on public.jam_saved_theme_searches;
create policy
  "Own jam saved theme searches only"
  on public.jam_saved_theme_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'jam_saved_theme_searches')
  then
    alter publication supabase_realtime add table
      public.jam_saved_theme_searches;
  end if;
end $$;

create or replace function
  public.jam_saved_theme_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'jam_saved_theme_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.jam_saved_theme_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.jam_saved_theme_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.jam_theme_enabled();
$$;
revoke all on function
  public.jam_saved_theme_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are themes
-- from live rooms you are in (status
-- open) and next-theme vote options in
-- votes you took part in (you are in
-- the room, opened the vote, suggested
-- the option or cast a ballot): theme,
-- preset/custom scope, open/closed
-- status and the room host @username.
-- Member lists and vote counts are
-- never in the payload. None while off
-- or while Theme session is off.
create or replace function
  public.my_jam_saved_theme_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .jam_saved_theme_searches_enabled();
  v_parent boolean := public
    .jam_saved_theme_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'jam_saved_theme_searches_views');
    perform public.bump_daily_stat(
      'jam_saved_theme_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'theme', t.theme,
                  'scope', t.scope,
                  'status', t.status,
                  'host', t.host)
                order by t.theme, t.status, t.host)
              from (
                select distinct
                  x.theme, x.scope, x.status, x.host
                from (
                  select r.theme_text as theme,
                    case when r.theme_preset is not null
                      then 'preset' else 'custom' end
                      as scope,
                    'open' as status,
                    '@' || coalesce(pr.username, '')
                      as host
                  from public.listening_rooms r
                  left join public.user_profiles pr
                    on pr.id = r.host_id
                  where r.theme_text is not null
                    and r.expires_at > now()
                    and (r.host_id = v_me
                      or exists (select 1
                        from public.listening_members m
                        where m.room_code = r.code
                          and m.user_id = v_me))
                  union all
                  select o.label,
                    case when o.preset is not null
                      then 'preset' else 'custom' end,
                    v.status,
                    '@' || coalesce(pr.username, '')
                  from public.jam_theme_vote_options o
                  join public.jam_theme_votes v
                    on v.id = o.vote_id
                  join public.listening_rooms r
                    on r.code = o.room_code
                  left join public.user_profiles pr
                    on pr.id = r.host_id
                  where o.suggested_by = v_me
                    or v.opened_by = v_me
                    or exists (select 1
                        from public.jam_theme_vote_ballots b
                        where b.vote_id = v.id
                          and b.user_id = v_me)
                    or exists (select 1
                        from public.listening_members m
                        where m.room_code = r.code
                          and m.user_id = v_me)
                ) x
              ) t
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.scope = '' or t.scope = s.scope)
                and (s.status = ''
                  or t.status = s.status)
                and (lower(t.theme) like
                      '%' || k.kw || '%'
                  or lower(t.status) like
                      '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.jam_saved_theme_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_jam_saved_theme_searches(boolean)
  from public, anon;
grant execute on function
  public.my_jam_saved_theme_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Scope/status are central Theme
-- session / next-theme vote values
-- (or empty for any).
create or replace function
  public.save_jam_saved_theme_search(
    p_id uuid,
    p_keyword text,
    p_scope text,
    p_status text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_scope text := btrim(coalesce(p_scope, ''));
  v_status text := btrim(coalesce(p_status, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public.jam_saved_theme_searches_enabled()
      or not public
        .jam_saved_theme_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_scope not in ('', 'preset', 'custom')
      or v_status not in ('', 'open', 'closed') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.jam_saved_theme_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.jam_saved_theme_searches (
        user_id, keyword, scope, status)
    values (v_me, v_keyword, v_scope, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'jam_saved_theme_searches_added');
    perform public.bump_daily_stat(
      'jam_saved_theme_searches_added');
  else
    update public.jam_saved_theme_searches
    set keyword = v_keyword,
        scope = v_scope,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'jam_saved_theme_searches_edited');
    perform public.bump_daily_stat(
      'jam_saved_theme_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_jam_saved_theme_search(
    uuid, text, text, text)
  from public, anon;
grant execute on function
  public.save_jam_saved_theme_search(
    uuid, text, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_jam_saved_theme_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.jam_saved_theme_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'jam_saved_theme_searches_deleted');
  perform public.bump_daily_stat(
    'jam_saved_theme_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_jam_saved_theme_search(uuid)
  from public, anon;
grant execute on function
  public.delete_jam_saved_theme_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_jam_saved_theme_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamSavedThemeSearchesNow',
      (select count(*)
        from public.jam_saved_theme_searches),
    'jamSavedThemeSearchPeopleNow',
      (select count(distinct user_id)
        from public.jam_saved_theme_searches),
    'jamSavedThemeSearchesAdded',
      public.lifetime_stat(
        'jam_saved_theme_searches_added'),
    'jamSavedThemeSearchesAddedToday',
      public.daily_stat(
        'jam_saved_theme_searches_added'),
    'jamSavedThemeSearchesEdited',
      public.lifetime_stat(
        'jam_saved_theme_searches_edited'),
    'jamSavedThemeSearchesDeleted',
      public.lifetime_stat(
        'jam_saved_theme_searches_deleted'),
    'jamSavedThemeSearchViews',
      public.lifetime_stat(
        'jam_saved_theme_searches_views'),
    'jamSavedThemeSearchViewsToday',
      public.daily_stat(
        'jam_saved_theme_searches_views'));
end;
$$;
revoke all on function
  public.admin_jam_saved_theme_search_stats()
  from public, anon;
grant execute on function
  public.admin_jam_saved_theme_search_stats()
  to authenticated;

create or replace function
  public
    .dates_saved_event_prep_search_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.dates_saved_event_prep_searches_enabled()
    and public
      .dates_saved_event_prep_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'dates_saved_event_prep_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .dates_saved_event_prep_search_status_filter_enabled()
  from public, anon, authenticated;

-- Saved event-prep searches read gains
-- the status filter toggle state (v706
-- SMALL); otherwise the v705 read is
-- unchanged.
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
    'statusFilterEnabled', public
      .dates_saved_event_prep_search_status_filter_enabled(),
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

-- Count a status-filter use; never
-- which status.
create or replace function
  public.record_dates_saved_event_prep_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .dates_saved_event_prep_search_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'dates_saved_event_prep_search_status_filter_uses');
  perform public.bump_daily_stat(
    'dates_saved_event_prep_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_dates_saved_event_prep_search_status_filter()
  from public, anon;
grant execute on function
  public.record_dates_saved_event_prep_search_status_filter()
  to authenticated;

create or replace function
  public
    .admin_dates_saved_event_prep_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesSavedEventPrepSearchStatusFilterUses',
      public.lifetime_stat(
        'dates_saved_event_prep_search_status_filter_uses'),
    'datesSavedEventPrepSearchStatusFilterUsesToday',
      public.daily_stat(
        'dates_saved_event_prep_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_dates_saved_event_prep_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_dates_saved_event_prep_search_status_filter_stats()
  to authenticated;
