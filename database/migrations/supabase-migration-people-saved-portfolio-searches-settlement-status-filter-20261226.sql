-- People saved portfolio searches (v681 BIG)
-- + Split saved settlement search status
-- filter (v681 SMALL). Saved portfolio
-- searches: a signed-in person keeps their
-- own searches only (a keyword plus an
-- optional skill category from the central
-- portfolio skill categories); the line
-- naming the visible opted-in portfolios
-- that match (keyword in the @username,
-- headline or skills; a chosen category
-- needs a skill in it) is worked out on
-- open on the server with the portfolio
-- visibility rules exactly -- signed-in,
-- owner turned visibility on, active and
-- discoverable as portfolio search requires,
-- blocked pairs either way and the caller
-- never show -- and carries only @username,
-- headline and skills, never project links
-- or contact details. Nothing about a match
-- is stored and no alerts are sent. Status
-- filter: plain All plus each central status
-- present in your own saved settlement
-- searches (any-status searches only under
-- All), central history order, composing
-- with the own-search text. Only a count of
-- uses is recorded, never which status.
-- Lifetime counters only grow. Bounds mirror
-- PEOPLE.portfolio.savedSearches,
-- PEOPLE.portfolio.skillCategories,
-- SPLIT.settlementSavedSearches and
-- SPLIT.settlementSavedSearches.statusFilter.

insert into public.site_settings (key, value) values
  ('people_portfolio_saved_searches_enabled',
    'true'),
  ('split_saved_settlement_searches_status_filter_enabled',
    'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_portfolio_saved_searches_added', 0),
  ('people_portfolio_saved_searches_edited', 0),
  ('people_portfolio_saved_searches_deleted', 0),
  ('people_portfolio_saved_searches_views', 0),
  ('split_saved_settlement_search_status_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists
  public.people_portfolio_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id)
    on delete cascade,
  keyword text not null
    check (char_length(btrim(keyword))
      between 2 and 80),
  category text not null default ''
    check (category in ('', 'Programming', 'Design',
      'Music', 'Sports', 'Writing', 'Speaking',
      'Organising', 'Other')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists
  people_portfolio_saved_searches_user_idx
  on public.people_portfolio_saved_searches
  (user_id, created_at desc);

alter table public.people_portfolio_saved_searches
  enable row level security;
revoke all on public.people_portfolio_saved_searches
  from public, anon;
revoke all on public.people_portfolio_saved_searches
  from authenticated;
grant select on public.people_portfolio_saved_searches
  to authenticated;
drop policy if exists
  "Own people portfolio saved searches only"
  on public.people_portfolio_saved_searches;
create policy
  "Own people portfolio saved searches only"
  on public.people_portfolio_saved_searches
  for select to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename =
                     'people_portfolio_saved_searches')
  then
    alter publication supabase_realtime add table
      public.people_portfolio_saved_searches;
  end if;
end $$;

create or replace function
  public.people_portfolio_saved_searches_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key =
      'people_portfolio_saved_searches_enabled'
      and value = 'false');
$$;
revoke all on function
  public.people_portfolio_saved_searches_enabled()
  from public, anon, authenticated;

create or replace function
  public.people_portfolio_saved_searches_parent_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.people_portfolio_enabled();
$$;
revoke all on function
  public.people_portfolio_saved_searches_parent_enabled()
  from public, anon, authenticated;

-- Own saved searches always (so deleting works
-- while off). Matches are only visible opted-in
-- portfolios under the portfolio visibility
-- rules exactly, by @username, headline and
-- skills; the payload carries @username,
-- headline and skills only. None while off or
-- while portfolios are off.
create or replace function
  public.my_people_portfolio_saved_searches(
    p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean :=
    public.people_portfolio_saved_searches_enabled();
  v_parent boolean := public
    .people_portfolio_saved_searches_parent_enabled();
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if coalesce(p_count_view, false) and v_enabled
      and v_parent then
    perform public.bump_lifetime_stat(
      'people_portfolio_saved_searches_views');
    perform public.bump_daily_stat(
      'people_portfolio_saved_searches_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'parentEnabled', v_parent,
    'searches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id,
          'keyword', s.keyword,
          'category', s.category,
          'createdAt', s.created_at,
          'matches', case
            when v_enabled and v_parent then coalesce((
              select jsonb_agg(jsonb_build_object(
                  'username', p.username,
                  'headline', pf.headline,
                  'skills', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'category', sk.category,
                        'tag', sk.tag)
                      order by sk.created_at, sk.id)
                    from public
                      .profile_portfolio_skills sk
                    where sk.user_id = p.id),
                    '[]'::jsonb))
                order by p.username)
              from public.user_profiles p
              join public.profile_portfolios pf
                on pf.user_id = p.id and pf.visible
              cross join lateral (select
                replace(replace(replace(
                  lower(btrim(s.keyword)),
                  '\', '\\'), '%', '\%'),
                  '_', '\_') as kw) k
              where p.id <> v_me
                and p.is_active = true
                and p.is_discoverable = true
                and public.people_portfolio_visible(p.id)
                and (s.category = ''
                  or exists (select 1 from public
                      .profile_portfolio_skills sc
                    where sc.user_id = p.id
                      and sc.category = s.category))
                and (
                  lower(p.username) like
                    '%' || k.kw || '%'
                  or lower('@' || p.username) like
                    '%' || k.kw || '%'
                  or lower(pf.headline) like
                    '%' || k.kw || '%'
                  or exists (select 1 from public
                      .profile_portfolio_skills sm
                    where sm.user_id = p.id
                      and (lower(sm.tag) like
                            '%' || k.kw || '%'
                        or lower(sm.category) like
                            '%' || k.kw || '%'))))
              , '[]'::jsonb)
            else '[]'::jsonb end)
        order by s.created_at desc, s.keyword)
      from public.people_portfolio_saved_searches s
      where s.user_id = v_me),
      '[]'::jsonb));
end;
$$;
revoke all on function
  public.my_people_portfolio_saved_searches(boolean)
  from public, anon;
grant execute on function
  public.my_people_portfolio_saved_searches(boolean)
  to authenticated;

-- Add or edit your own saved search. Category
-- must come from the central list (or be
-- empty for all categories).
create or replace function
  public.save_people_portfolio_saved_search(
    p_id uuid,
    p_keyword text,
    p_category text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_keyword text := btrim(coalesce(p_keyword, ''));
  v_category text := btrim(coalesce(p_category, ''));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  if not public
        .people_portfolio_saved_searches_enabled()
      or not public
        .people_portfolio_saved_searches_parent_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  if char_length(v_keyword) not between 2 and 80
      or v_category not in ('', 'Programming',
        'Design', 'Music', 'Sports', 'Writing',
        'Speaking', 'Organising', 'Other') then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is null then
    if (select count(*)
        from public.people_portfolio_saved_searches
        where user_id = v_me) >= 100 then
      return jsonb_build_object('ok', false);
    end if;
    insert into
      public.people_portfolio_saved_searches (
        user_id, keyword, category)
    values (v_me, v_keyword, v_category)
    returning id into v_id;
    perform public.bump_lifetime_stat(
      'people_portfolio_saved_searches_added');
    perform public.bump_daily_stat(
      'people_portfolio_saved_searches_added');
  else
    update public.people_portfolio_saved_searches
    set keyword = v_keyword,
        category = v_category,
        updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      raise exception 'Own saved searches only';
    end if;
    perform public.bump_lifetime_stat(
      'people_portfolio_saved_searches_edited');
    perform public.bump_daily_stat(
      'people_portfolio_saved_searches_edited');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_people_portfolio_saved_search(
    uuid, text, text)
  from public, anon;
grant execute on function
  public.save_people_portfolio_saved_search(
    uuid, text, text)
  to authenticated;

-- Deleting your own saved search works while off.
create or replace function
  public.delete_people_portfolio_saved_search(
    p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in required';
  end if;
  delete from public.people_portfolio_saved_searches
  where id = p_id and user_id = v_me;
  if not found then
    raise exception 'Own saved searches only';
  end if;
  perform public.bump_lifetime_stat(
    'people_portfolio_saved_searches_deleted');
  perform public.bump_daily_stat(
    'people_portfolio_saved_searches_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_people_portfolio_saved_search(uuid)
  from public, anon;
grant execute on function
  public.delete_people_portfolio_saved_search(uuid)
  to authenticated;

-- Count-only stats; never any search detail.
create or replace function
  public.admin_people_portfolio_saved_search_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peoplePortfolioSavedSearchesNow',
      (select count(*)
        from public.people_portfolio_saved_searches),
    'peoplePortfolioSavedSearchPeopleNow',
      (select count(distinct user_id)
        from public.people_portfolio_saved_searches),
    'peoplePortfolioSavedSearchesAdded',
      public.lifetime_stat(
        'people_portfolio_saved_searches_added'),
    'peoplePortfolioSavedSearchesAddedToday',
      public.daily_stat(
        'people_portfolio_saved_searches_added'),
    'peoplePortfolioSavedSearchesEdited',
      public.lifetime_stat(
        'people_portfolio_saved_searches_edited'),
    'peoplePortfolioSavedSearchesDeleted',
      public.lifetime_stat(
        'people_portfolio_saved_searches_deleted'),
    'peoplePortfolioSavedSearchViews',
      public.lifetime_stat(
        'people_portfolio_saved_searches_views'),
    'peoplePortfolioSavedSearchViewsToday',
      public.daily_stat(
        'people_portfolio_saved_searches_views'));
end;
$$;
revoke all on function
  public.admin_people_portfolio_saved_search_stats()
  from public, anon;
grant execute on function
  public.admin_people_portfolio_saved_search_stats()
  to authenticated;

create or replace function
  public.split_saved_settlement_searches_status_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.split_saved_settlement_searches_enabled()
    and public
      .split_saved_settlement_searches_parent_enabled()
    and not exists (select 1 from public.site_settings
      where key =
        'split_saved_settlement_searches_status_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.split_saved_settlement_searches_status_filter_enabled()
  from public, anon, authenticated;

-- Split saved settlement searches read gains
-- the status filter toggle state (v681
-- SMALL); otherwise the v680 read is
-- unchanged.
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
    'statusFilterEnabled', public
      .split_saved_settlement_searches_status_filter_enabled(),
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

-- Count a status-filter use; never which status.
create or replace function
  public.record_split_saved_settlement_search_status_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if not public
      .split_saved_settlement_searches_status_filter_enabled()
  then
    return jsonb_build_object('ok', false,
      'enabled', false);
  end if;
  perform public.bump_lifetime_stat(
    'split_saved_settlement_search_status_filter_uses');
  perform public.bump_daily_stat(
    'split_saved_settlement_search_status_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_split_saved_settlement_search_status_filter()
  from public, anon;
grant execute on function
  public.record_split_saved_settlement_search_status_filter()
  to authenticated;

create or replace function
  public.admin_split_saved_settlement_search_status_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSavedSettlementSearchStatusFilterUses',
      public.lifetime_stat(
        'split_saved_settlement_search_status_filter_uses'),
    'splitSavedSettlementSearchStatusFilterUsesToday',
      public.daily_stat(
        'split_saved_settlement_search_status_filter_uses'));
end;
$$;
revoke all on function
  public.admin_split_saved_settlement_search_status_filter_stats()
  from public, anon;
grant execute on function
  public.admin_split_saved_settlement_search_status_filter_stats()
  to authenticated;
