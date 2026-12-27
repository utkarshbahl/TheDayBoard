-- Placements saved offer searches (v678 BIG)
-- + Academics saved backlog search subject
-- filter (v678 SMALL). Saved offer searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus an optional status from
-- offer comparison's own central list); the
-- line naming their own offers that match
-- (keyword in company or role) is worked out
-- on open on the server from their own offers
-- only -- company, role, status and joining
-- date, never CTC, stipend, bond, notes or
-- location -- nothing about a match is stored
-- and no alerts are sent. Subject filter:
-- plain All plus each subject present in your
-- own saved backlog searches (any-subject
-- searches only under All), alphabetical
-- because subjects are your own words,
-- composing with the own-search text. Only a
-- count of uses is recorded, never which
-- subject. Lifetime counters only grow. Bounds
-- mirror PLACEMENTS.savedOfferSearches,
-- PLACEMENTS.offerComparison and
-- ACADEMICS.savedBacklogSearches.subjectFilter.

insert into public.site_settings (key, value) values
  ('placements_saved_offer_searches_enabled',
    'true'),
  ('academics_saved_backlog_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('placement_saved_offer_searches_added', 0),
  ('placement_saved_offer_searches_edited', 0),
  ('placement_saved_offer_searches_deleted', 0),
  ('placement_saved_offer_searches_views', 0),
  ('academics_saved_backlog_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.placement_saved_offer_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'considering',
      'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  placement_saved_offer_searches_user_idx
  on public.placement_saved_offer_searches
  (user_id, created_at desc);

alter table public.placement_saved_offer_searches
  enable row level security;
revoke all on public.placement_saved_offer_searches
  from public, anon;
revoke all on public.placement_saved_offer_searches
  from authenticated;
grant select on public.placement_saved_offer_searches
  to authenticated;
drop policy if exists
  "Own placement saved offer searches only"
  on public.placement_saved_offer_searches;
create policy
  "Own placement saved offer searches only"
  on public.placement_saved_offer_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'placement_saved_offer_searches')
  then
    alter publication supabase_realtime add table
      public.placement_saved_offer_searches;
  end if;
end $$;

create or replace function
  public.placements_saved_offer_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'placements_saved_offer_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.placements_saved_offer_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.placements_saved_offer_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.placements_offer_comparison_enabled();
$$;
revoke all on function
  public.placements_saved_offer_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only the caller's own
-- offers, by company and role; never CTC,
-- stipend, bond, notes or location. None while
-- off or while offer comparison is off.
create or replace function
  public.my_placement_saved_offer_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.placements_saved_offer_searches_enabled();
  v_parent boolean := public
    .placements_saved_offer_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'placement_saved_offer_searches_views');
    perform public.bump_daily_stat(
      'placement_saved_offer_searches_views');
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
                  'company', o.company,
                  'role', o.role,
                  'status', o.status,
                  'joiningDate', o.joining_date)
                order by o.joining_date nulls last,
                  o.company, o.role)
              from public.placement_offers o
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where o.user_id = v_me
                and (s.status = ''
                  or o.status = s.status)
                and (
                  lower(o.company) like
                    '%' || k.kw || '%'
                  or lower(o.role) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.placement_saved_offer_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_placement_saved_offer_searches(boolean)
  from public, anon;
grant execute on function
  public.my_placement_saved_offer_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. Status
-- must come from the central offer comparison
-- list (or be empty for any).
create or replace function
  public.save_placement_saved_offer_search(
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
  if not public
        .placements_saved_offer_searches_enabled()
      or not public
        .placements_saved_offer_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'considering',
        'accepted', 'declined') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.placement_saved_offer_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.placement_saved_offer_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'placement_saved_offer_searches_added');
    perform public.bump_daily_stat(
      'placement_saved_offer_searches_added');
  else
    update public.placement_saved_offer_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'placement_saved_offer_searches_edited');
    perform public.bump_daily_stat(
      'placement_saved_offer_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_saved_offer_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_placement_saved_offer_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_placement_saved_offer_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.placement_saved_offer_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'placement_saved_offer_searches_deleted');
  perform public.bump_daily_stat(
    'placement_saved_offer_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_placement_saved_offer_search(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_saved_offer_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_placement_saved_offer_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementSavedOfferSearchesNow',
      (select count(*)
        from public.placement_saved_offer_searches),
    'placementSavedOfferSearchPeopleNow',
      (select count(distinct user_id)
        from public.placement_saved_offer_searches),
    'placementSavedOfferSearchesAdded',
      public.lifetime_stat(
        'placement_saved_offer_searches_added'),
    'placementSavedOfferSearchesAddedToday',
      public.daily_stat(
        'placement_saved_offer_searches_added'),
    'placementSavedOfferSearchesEdited',
      public.lifetime_stat(
        'placement_saved_offer_searches_edited'),
    'placementSavedOfferSearchesDeleted',
      public.lifetime_stat(
        'placement_saved_offer_searches_deleted'),
    'placementSavedOfferSearchViews',
      public.lifetime_stat(
        'placement_saved_offer_searches_views'),
    'placementSavedOfferSearchViewsToday',
      public.daily_stat(
        'placement_saved_offer_searches_views'));
end;
$$;
revoke all on function
  public.admin_placement_saved_offer_search_stats()
  from public, anon;
grant execute on function
  public.admin_placement_saved_offer_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_backlog_search_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_backlog_searches_enabled()
    and public
      .academics_saved_backlog_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_backlog_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_backlog_search_subject_filter_enabled()
  from public, anon, authenticated;

-- Academics saved backlog searches read gains
-- the subject filter toggle state (v678
-- SMALL); otherwise the v677 read is unchanged.
create or replace function
  public.my_academics_saved_backlog_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_backlog_searches_enabled();
  v_parent boolean := public
    .academics_saved_backlog_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_backlog_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_backlog_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjectFilterEnabled', public
      .academics_saved_backlog_search_subject_filter_enabled(),
    'subjects', case
      when v_enabled and v_parent then coalesce((
        select jsonb_agg(d.subject order by d.subject)
        from (select distinct btrim(i.subject) as subject
              from public.academics_backlog_items i
              where i.user_id = v_me
                and btrim(i.subject) <> '') d),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'reason', s.reason,
          'priority', s.priority,
          'status', s.status,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'subject', i.subject,
                  'topic', i.topic,
                  'status', i.status,
                  'priority', i.priority,
                  'clearBy', i.clear_by,
                  'clearedOn', i.cleared_on)
                order by i.status = 'cleared',
                  i.clear_by nulls last, i.subject,
                  i.topic)
              from public.academics_backlog_items i
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where i.user_id = v_me
                and (s.subject = ''
                  or btrim(i.subject) = s.subject)
                and (s.reason = ''
                  or i.reason = s.reason)
                and (s.priority = ''
                  or i.priority = s.priority)
                and (s.status = ''
                  or i.status = s.status)
                and (
                  lower(i.subject) like
                    '%' || k.kw || '%'
                  or lower(i.topic) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_backlog_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_backlog_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_backlog_searches(boolean)
  to authenticated;

-- Count a subject-filter use; never which subject.
create or replace function
  public.record_academics_saved_backlog_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_backlog_search_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_backlog_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_backlog_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_backlog_search_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_backlog_search_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_backlog_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedBacklogSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_backlog_search_subject_filter_uses'),
    'academicsSavedBacklogSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_backlog_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_backlog_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_backlog_search_subject_filter_stats()
  to authenticated;
