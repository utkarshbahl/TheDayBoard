-- Split saved settlement searches (v680 BIG)
-- + Academics saved PYQ search subject filter
-- (v680 SMALL). Saved settlement searches: a
-- signed-in person keeps their own searches
-- only (a keyword plus an optional status
-- from the group settlement day history
-- filter's own central list: open, closed or
-- outstanding); the line naming the group
-- settlements they are a member of that match
-- (keyword in the group name, status or a
-- snapshot line @username) is worked out on
-- open on the server from settlements in
-- their own groups only -- group, settlement
-- date, derived status and their own snapshot
-- lines in integer paise, never a settlement
-- they are not part of -- nothing about a
-- match is stored and no alerts are sent.
-- Subject filter: plain All plus each subject
-- present in your own saved PYQ searches
-- (any-subject searches only under All),
-- alphabetical, composing with the own-search
-- text. Only a count of uses is recorded,
-- never which subject. Lifetime counters only
-- grow. Bounds mirror
-- SPLIT.settlementSavedSearches,
-- SPLIT_GROUPS.settlementDay.historyFilter,
-- ACADEMICS.savedPyqSearches and
-- ACADEMICS.savedPyqSearches.subjectFilter.

insert into public.site_settings (key, value) values
  ('split_saved_settlement_searches_enabled',
    'true'),
  ('academics_saved_pyq_searches_subject_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('split_saved_settlement_searches_added', 0),
  ('split_saved_settlement_searches_edited', 0),
  ('split_saved_settlement_searches_deleted', 0),
  ('split_saved_settlement_searches_views', 0),
  ('academics_saved_pyq_search_subject_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.split_saved_settlement_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  status text not null default ''
    check (status in ('', 'open', 'closed',
      'outstanding')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  split_saved_settlement_searches_user_idx
  on public.split_saved_settlement_searches
  (user_id, created_at desc);

alter table public.split_saved_settlement_searches
  enable row level security;
revoke all on public.split_saved_settlement_searches
  from public, anon;
revoke all on public.split_saved_settlement_searches
  from authenticated;
grant select on public.split_saved_settlement_searches
  to authenticated;
drop policy if exists
  "Own split saved settlement searches only"
  on public.split_saved_settlement_searches;
create policy
  "Own split saved settlement searches only"
  on public.split_saved_settlement_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'split_saved_settlement_searches')
  then
    alter publication supabase_realtime add table
      public.split_saved_settlement_searches;
  end if;
end $$;

create or replace function
  public.split_saved_settlement_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'split_saved_settlement_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.split_saved_settlement_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.split_saved_settlement_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_group_settlement_day_enabled();
$$;
revoke all on function
  public.split_saved_settlement_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only group
-- settlements in groups the caller belongs
-- to, by group name, derived status and line
-- @username; the payload carries the caller's
-- own snapshot lines only. None while off or
-- while group settlement day is off.
create or replace function
  public.my_split_saved_settlement_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.split_saved_settlement_searches_enabled();
  v_parent boolean := public
    .split_saved_settlement_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'split_saved_settlement_searches_views');
    perform public.bump_daily_stat(
      'split_saved_settlement_searches_views');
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
                  'groupName', g.name,
                  'settlementDate', d.settlement_date,
                  'status', x.derived_status,
                  'lines', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'fromUsername',
                          l.from_username,
                        'toUsername', l.to_username,
                        'amountPaise', l.amount_paise)
                      order by l.created_at, l.id)
                    from public
                      .split_group_settlement_lines l
                    where l.settlement_id = d.id
                      and (l.from_user = v_me
                        or l.to_user = v_me)),
                    '[]'::jsonb))
                order by d.settlement_date desc,
                  d.created_at desc, g.name)
              from public.split_group_settlement_days d
              join public.split_groups g
                on g.id = d.group_id
              cross join lateral (select
                case
                  when d.status = 'open' then 'open'
                  when exists (select 1 from public
                      .split_group_settlement_lines l2
                    where l2.settlement_id = d.id
                      and l2.state <> 'confirmed')
                    then 'outstanding'
                  else 'closed' end
                as derived_status) x
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where public.is_split_group_member(
                  d.group_id, v_me)
                and (s.status = ''
                  or x.derived_status = s.status)
                and (
                  lower(g.name) like
                    '%' || k.kw || '%'
                  or x.derived_status like
                    '%' || k.kw || '%'
                  or lower(case x.derived_status
                      when 'open' then 'Open'
                      when 'closed' then 'Closed'
                      else 'Outstanding' end) like
                    '%' || k.kw || '%'
                  or exists (select 1 from public
                      .split_group_settlement_lines l3
                    where l3.settlement_id = d.id
                      and (lower(l3.from_username)
                            like '%' || k.kw || '%'
                        or lower(l3.to_username)
                            like '%' || k.kw || '%'
                        or lower('@'
                            || l3.from_username)
                            like '%' || k.kw || '%'
                        or lower('@'
                            || l3.to_username)
                            like '%' || k.kw || '%'))))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.split_saved_settlement_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_split_saved_settlement_searches(boolean)
  from public, anon;
grant execute on function
  public.my_split_saved_settlement_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. Status
-- must come from the central list (or be
-- empty for any).
create or replace function
  public.save_split_saved_settlement_search(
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
        .split_saved_settlement_searches_enabled()
      or not public
        .split_saved_settlement_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_status not in ('', 'open', 'closed',
        'outstanding') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.split_saved_settlement_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.split_saved_settlement_searches (
        user_id, keyword, status)
    values (v_me, v_keyword, v_status)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'split_saved_settlement_searches_added');
    perform public.bump_daily_stat(
      'split_saved_settlement_searches_added');
  else
    update public.split_saved_settlement_searches
    set keyword = v_keyword,
        status = v_status,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'split_saved_settlement_searches_edited');
    perform public.bump_daily_stat(
      'split_saved_settlement_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_split_saved_settlement_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_split_saved_settlement_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_split_saved_settlement_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.split_saved_settlement_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_settlement_searches_deleted');
  perform public.bump_daily_stat(
    'split_saved_settlement_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_split_saved_settlement_search(uuid)
  from public, anon;
grant execute on function
  public.delete_split_saved_settlement_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_split_saved_settlement_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedSettlementSearchesNow',
      (select count(*)
        from public.split_saved_settlement_searches),
    'splitSavedSettlementSearchPeopleNow',
      (select count(distinct user_id)
        from public.split_saved_settlement_searches),
    'splitSavedSettlementSearchesAdded',
      public.lifetime_stat(
        'split_saved_settlement_searches_added'),
    'splitSavedSettlementSearchesAddedToday',
      public.daily_stat(
        'split_saved_settlement_searches_added'),
    'splitSavedSettlementSearchesEdited',
      public.lifetime_stat(
        'split_saved_settlement_searches_edited'),
    'splitSavedSettlementSearchesDeleted',
      public.lifetime_stat(
        'split_saved_settlement_searches_deleted'),
    'splitSavedSettlementSearchViews',
      public.lifetime_stat(
        'split_saved_settlement_searches_views'),
    'splitSavedSettlementSearchViewsToday',
      public.daily_stat(
        'split_saved_settlement_searches_views'));
end;
$$;
revoke all on function
  public.admin_split_saved_settlement_search_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_settlement_search_stats()
  to authenticated;

create or replace function
  public.academics_saved_pyq_searches_subject_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.academics_saved_pyq_searches_enabled()
    and public
      .academics_saved_pyq_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'academics_saved_pyq_searches_subject_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.academics_saved_pyq_searches_subject_filter_enabled()
  from public, anon, authenticated;

-- Academics saved PYQ searches read gains the
-- subject filter toggle state (v680 SMALL);
-- otherwise the v679 read is unchanged.
create or replace function
  public.my_academics_saved_pyq_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.academics_saved_pyq_searches_enabled();
  v_parent boolean := public
    .academics_saved_pyq_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'academics_saved_pyq_searches_views');
    perform public.bump_daily_stat(
      'academics_saved_pyq_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'subjectFilterEnabled', public
      .academics_saved_pyq_searches_subject_filter_enabled(),
    'subjects', case
      when v_enabled and v_parent then coalesce((
        select jsonb_agg(d.subject order by d.subject)
        from (select distinct btrim(p.subject) as subject
              from public.academics_pyq_papers p
              where p.user_id = v_me
                and btrim(p.subject) <> '') d),
        '[]'::jsonb)
      else '[]'::jsonb end,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'subject', s.subject,
          'examType', s.exam_type,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'subject', p.subject,
                  'year', p.year,
                  'examType', p.exam_type,
                  'status', case
                    when a.attempts > 0
                      then 'attempted'
                    else 'not-started' end,
                  'bestScore', a.best_score,
                  'totalMarks', p.total_marks)
                order by p.year desc, p.subject,
                  p.exam_type)
              from public.academics_pyq_papers p
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              cross join lateral (
                select count(*) as attempts,
                  max(t.score) as best_score
                from public.academics_pyq_attempts t
                where t.paper_id = p.id
                  and t.user_id = v_me) a
              where p.user_id = v_me
                and (s.subject = ''
                  or btrim(p.subject) = s.subject)
                and (s.exam_type = ''
                  or p.exam_type = s.exam_type)
                and (
                  lower(p.subject) like
                    '%' || k.kw || '%'
                  or p.year::text like
                    '%' || k.kw || '%'
                  or lower(p.exam_type) like
                    '%' || k.kw || '%'
                  or lower(case p.exam_type
                      when 'mid-sem' then 'Mid-sem'
                      when 'end-sem' then 'End-sem'
                      when 'quiz' then 'Quiz'
                      else 'Other' end) like
                    '%' || k.kw || '%'))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.academics_saved_pyq_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_academics_saved_pyq_searches(boolean)
  from public, anon;
grant execute on function
  public.my_academics_saved_pyq_searches(boolean)
  to authenticated;

-- Count a subject-filter use; never which subject.
create or replace function
  public.record_academics_saved_pyq_search_subject_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .academics_saved_pyq_searches_subject_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'academics_saved_pyq_search_subject_filter_uses');
  perform public.bump_daily_stat(
    'academics_saved_pyq_search_subject_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_academics_saved_pyq_search_subject_filter()
  from public, anon;
grant execute on function
  public.record_academics_saved_pyq_search_subject_filter()
  to authenticated;

create or replace function
  public.admin_academics_saved_pyq_search_subject_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'academicsSavedPyqSearchSubjectFilterUses',
      public.lifetime_stat(
        'academics_saved_pyq_search_subject_filter_uses'),
    'academicsSavedPyqSearchSubjectFilterUsesToday',
      public.daily_stat(
        'academics_saved_pyq_search_subject_filter_uses'));
end;
$$;
revoke all on function
  public.admin_academics_saved_pyq_search_subject_filter_stats()
  from public, anon;
grant execute on function
  public.admin_academics_saved_pyq_search_subject_filter_stats()
  to authenticated;
