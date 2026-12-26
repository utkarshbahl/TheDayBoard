-- Home saved today searches (v730 BIG;
-- Dates saved calendar searches already
-- exist as saved date searches, so this
-- is the fallback) + Lost saved vault
-- search status filter (v730 SMALL).
-- Saved today searches: a signed-in
-- person keeps their own searches only
-- (a keyword plus an optional central
-- scope); the line naming only their
-- own or member today items (scope,
-- name and detail only; keyword matches
-- those, and notes, room codes, member
-- lists and counts are never matched
-- or in the payload) is worked out on
-- open on the server for the owner
-- only. No aggregate counts, nothing
-- about a match is stored and no
-- alerts are sent. Status filter:
-- plain All plus each status present
-- in your own saved vault searches
-- (any-status only under All), central
-- order, composing with the own-search
-- text. Only a count of uses is
-- recorded, never which status.
-- Lifetime counters only grow. Bounds
-- mirror HOME.daySummary.today
-- .savedSearches and LOST_FOUND.vault
-- .savedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('home_saved_today_searches_enabled',
    'true'),
  ('lost_found_saved_vault_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('home_saved_today_searches_added', 0),
  ('home_saved_today_searches_edited', 0),
  ('home_saved_today_searches_deleted', 0),
  ('home_saved_today_searches_views', 0),
  ('lost_found_saved_vault_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.home_saved_today_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  scope text not null default ''
    check (scope in ('', 'class',
      'assignment', 'study', 'bus', 'jam')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  home_saved_today_searches_user_idx
  on public.home_saved_today_searches
  (user_id, created_at desc);

alter table
  public.home_saved_today_searches
  enable row level security;
revoke all on
  public.home_saved_today_searches
  from public, anon;
revoke all on
  public.home_saved_today_searches
  from authenticated;
grant select on
  public.home_saved_today_searches
  to authenticated;
drop policy if exists
  "Own home saved today searches only"
  on public.home_saved_today_searches;
create policy
  "Own home saved today searches only"
  on public.home_saved_today_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'home_saved_today_searches')
  then
    alter publication supabase_realtime add table
      public.home_saved_today_searches;
  end if;
end $$;

create or replace function
  public.home_saved_today_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'home_saved_today_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.home_saved_today_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.home_saved_today_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('home_day_summary_enabled',
                  'home_today_centre_enabled')
      and value = 'false');
$$;
revoke all on function
  public.home_saved_today_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting
-- works while off). Matches are only
-- your own or member today items,
-- scope, name and detail only; notes,
-- room codes, member lists and counts
-- are never matched or in the payload.
-- None while off or while the Today
-- panel is off. Each part also follows
-- its own feature toggle.
create or replace function
  public.my_home_saved_today_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .home_saved_today_searches_enabled();
  v_parent boolean := public
    .home_saved_today_searches_parent_enabled();
  v_today date :=
    (now() at time zone 'Asia/Kolkata')::date;
  v_off text[];
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'home_saved_today_searches_views');
    perform public.bump_daily_stat(
      'home_saved_today_searches_views');
  end if;
  select coalesce(array_agg(key), '{}') into v_off
    from public.site_settings where value = 'false';
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'scope', s.scope,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'scope', i.scope,
                  'name', i.name,
                  'detail', i.detail)
                order by i.ord, i.name)
              from (
                select 1 as ord, 'class' as scope,
                  c.subject as name,
                  btrim(coalesce(c.room, '') || ' '
                    || to_char(c.starts_at,
                      'HH24:MI')) as detail,
                  c.subject || ' '
                    || coalesce(c.room, '')
                    || ' class' as hay
                from public.personal_timetable_classes c
                where c.user_id = v_me
                  and not ('timetable_enabled'
                    = any (v_off))
                  and c.weekday =
                    extract(dow from v_today)::int
                union all
                select 2, 'assignment', a.title,
                  a.subject,
                  a.title || ' ' || a.subject
                    || ' assignment'
                from public.academics_assignments a
                where a.user_id = v_me
                  and not ('assignments_enabled'
                    = any (v_off))
                  and a.status <> 'done'
                  and a.due_on <= v_today
                union all
                select 3, 'study',
                  '@' || p.username,
                  to_char(st.starts_at, 'HH24:MI')
                    || '–'
                    || to_char(st.ends_at, 'HH24:MI'),
                  p.username || ' study slot'
                from public.people_study_slot_proposals st
                join public.user_profiles p
                  on p.id = case
                       when st.proposer_id = v_me
                       then st.recipient_id
                       else st.proposer_id end
                where (st.proposer_id = v_me
                       or st.recipient_id = v_me)
                  and not ('people_study_slots_enabled'
                    = any (v_off))
                  and st.status = 'accepted'
                  and st.weekday =
                    extract(dow from v_today)::int
                  and not exists (
                    select 1 from public.user_blocks b
                     where (b.blocker_id = v_me
                            and b.blocked_id = p.id)
                        or (b.blocker_id = p.id
                            and b.blocked_id = v_me))
                union all
                select 4, 'bus',
                  u.from_stop || ' → ' || u.to_stop,
                  to_char(u.usual_time, 'HH24:MI'),
                  u.from_stop || ' ' || u.to_stop
                    || ' bus'
                from (select d.from_stop, d.to_stop,
                        (select trip_time
                           from public.bus_commute_diary t
                          where t.user_id = v_me
                            and t.from_stop = d.from_stop
                            and t.to_stop = d.to_stop
                          group by trip_time
                          order by count(*) desc,
                                   max(trip_date) desc
                          limit 1) as usual_time
                      from public.bus_commute_diary d
                      where d.user_id = v_me
                        and not ('bus_commute_diary_enabled'
                          = any (v_off))
                      group by d.from_stop, d.to_stop
                      order by count(*) desc,
                               max(d.trip_date) desc
                      limit 1) u
                union all
                select 5, 'jam', j.name, 'Live now',
                  j.hay
                from (select
                        case when lr.host_id = v_me
                             then 'Your recent Jam room'
                             else '@' || hp.username
                               || ' Jam room' end as name,
                        coalesce(hp.username, '')
                          || ' jam room' as hay
                      from (select code, max(at) as at from (
                        select room_code as code,
                               last_seen_at as at
                          from public.listening_members
                         where user_id = v_me
                        union all
                        select room_code, created_at
                          from public.jam_my_history
                         where user_id = v_me
                           and room_code is not null) seen
                       group by code) cand
                join public.listening_rooms lr
                  on lr.code = cand.code
                 and lr.expires_at > now()
                      left join public.user_profiles hp
                        on hp.id = lr.host_id
                      order by cand.at desc
                      limit 1) j
              ) i
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where (s.scope = '' or i.scope = s.scope)
                and lower(i.hay) like
                      '%' || k.kw || '%')
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.home_saved_today_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_home_saved_today_searches(boolean)
  from public, anon;
grant execute on function
  public.my_home_saved_today_searches(boolean)
  to authenticated;

-- Add or edit your own saved search.
-- Scope is a central scope (or empty
-- for any scope).
create or replace function
  public.save_home_saved_today_search(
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
  if not public.home_saved_today_searches_enabled()
      or not public
        .home_saved_today_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_scope not in ('', 'class',
        'assignment', 'study', 'bus', 'jam') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.home_saved_today_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.home_saved_today_searches (
        user_id, keyword, scope)
    values (v_me, v_keyword, v_scope)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'home_saved_today_searches_added');
    perform public.bump_daily_stat(
      'home_saved_today_searches_added');
  else
    update public.home_saved_today_searches
    set keyword = v_keyword,
        scope = v_scope,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'home_saved_today_searches_edited');
    perform public.bump_daily_stat(
      'home_saved_today_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_home_saved_today_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_home_saved_today_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_home_saved_today_search(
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
    public.home_saved_today_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'home_saved_today_searches_deleted');
  perform public.bump_daily_stat(
    'home_saved_today_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_home_saved_today_search(uuid)
  from public, anon;
grant execute on function
  public.delete_home_saved_today_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_home_saved_today_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'homeSavedTodaySearchesNow',
      (select count(*)
        from public.home_saved_today_searches),
    'homeSavedTodaySearchPeopleNow',
      (select count(distinct user_id)
        from public.home_saved_today_searches),
    'homeSavedTodaySearchesAdded',
      public.lifetime_stat(
        'home_saved_today_searches_added'),
    'homeSavedTodaySearchesAddedToday',
      public.daily_stat(
        'home_saved_today_searches_added'),
    'homeSavedTodaySearchesEdited',
      public.lifetime_stat(
        'home_saved_today_searches_edited'),
    'homeSavedTodaySearchesDeleted',
      public.lifetime_stat(
        'home_saved_today_searches_deleted'),
    'homeSavedTodaySearchViews',
      public.lifetime_stat(
        'home_saved_today_searches_views'),
    'homeSavedTodaySearchViewsToday',
      public.daily_stat(
        'home_saved_today_searches_views'));
end;
$$;
revoke all on function
  public.admin_home_saved_today_search_stats()
  from public, anon;
grant execute on function
  public.admin_home_saved_today_search_stats()
  to authenticated;

create or replace function
  public
    .lost_found_saved_vault_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public
      .lost_found_saved_vault_searches_enabled()
    and public
      .lost_found_saved_vault_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'lost_found_saved_vault_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public
    .lost_found_saved_vault_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Saved vault searches read gains the
-- status filter toggle state (v730
-- SMALL); otherwise the v729 read is
-- unchanged.
create or replace function
  public.my_lost_found_saved_vault_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public
    .lost_found_saved_vault_searches_enabled();
  v_parent boolean := public
    .lost_found_saved_vault_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'lost_found_saved_vault_searches_views');
    perform public.bump_daily_stat(
      'lost_found_saved_vault_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'statusFilterEnabled', public
      .lost_found_saved_vault_searches_status_filter_enabled(),
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'name', e.name,
                  'category', e.category,
                  'status', e.status)
                order by (e.status = 'lost') desc,
                  e.created_at desc, e.id)
              from public.lost_found_vault_items e
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where e.user_id = v_me
                and (s.status = ''
                  or e.status = s.status)
                and (lower(e.name) like
                      '%' || k.kw || '%'
                  or lower(e.category) like
                      '%' || k.kw || '%'
                  or lower(e.usual_place) like
                      '%' || k.kw || '%'
                  or (case e.status
                        when 'with_me'
                          then 'with me'
                        else 'lost' end)
                      like '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.lost_found_saved_vault_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_lost_found_saved_vault_searches(boolean)
  from public, anon;
grant execute on function
  public.my_lost_found_saved_vault_searches(boolean)
  to authenticated;

create or replace function
  public
    .record_lost_found_saved_vault_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .lost_found_saved_vault_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'lost_found_saved_vault_search_status_filter_uses');
  perform public.bump_daily_stat(
    'lost_found_saved_vault_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public
    .record_lost_found_saved_vault_search_status_filter()
  from public, anon;
grant execute on function
  public
    .record_lost_found_saved_vault_search_status_filter()
  to authenticated;

-- Count-only stats; never any status detail.
create or replace function
  public
    .admin_lost_found_saved_vault_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundSavedVaultSearchStatusFilterUses',
      public.lifetime_stat(
        'lost_found_saved_vault_search_status_filter_uses'),
    'lostFoundSavedVaultSearchStatusFilterUsesToday',
      public.daily_stat(
        'lost_found_saved_vault_search_status_filter_uses'));
end;
$$;
revoke all on function
  public
    .admin_lost_found_saved_vault_search_status_filter_stats()
  from public, anon;
grant execute on function
  public
    .admin_lost_found_saved_vault_search_status_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
