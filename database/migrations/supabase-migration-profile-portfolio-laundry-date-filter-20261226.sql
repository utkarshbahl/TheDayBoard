-- Profile portfolio (v589 BIG) + Laundry slot date
-- filter (v589 SMALL). Portfolio: opt-in on the existing
-- People profile page, same single profile. Owner edits
-- headline, about, skill tags in central categories,
-- project entries (validated http/https link), club
-- entries from central CLUBS and a signed-in-only
-- visibility switch; Coding handles come from the
-- existing profile. Signed-in visitors see it only when
-- visible; blocked pairs never see it; People search
-- can match visible skills/projects. No view counts,
-- ratings, public aggregate counts or external sharing.
-- Filter: plain All/Today/Tomorrow/This week composing
-- with the slot lists; only a count of uses is recorded.
-- Lifetime counters only grow. Categories, club slugs
-- and limits mirror PEOPLE.portfolio / CLUBS; filter
-- mirrors LAUNDRY.slotBooking.dateFilter.

insert into public.site_settings (key, value) values
  ('people_portfolio_enabled', 'true'),
  ('laundry_slot_date_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('people_portfolios_created', 0),
  ('people_portfolio_saves', 0),
  ('people_portfolio_skills_added', 0),
  ('people_portfolio_projects_added', 0),
  ('people_portfolio_clubs_added', 0),
  ('people_portfolio_entries_deleted', 0),
  ('people_portfolio_searches', 0),
  ('laundry_slot_date_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.profile_portfolios (
  user_id uuid primary key
    references public.user_profiles (id) on delete cascade,
  headline text not null default ''
    check (char_length(headline) <= 90),
  about text not null default ''
    check (char_length(about) <= 600),
  visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.profile_portfolio_skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  category text not null check (category in (
    'Programming', 'Design', 'Music', 'Sports',
    'Writing', 'Speaking', 'Organising', 'Other')),
  tag text not null check (char_length(trim(tag))
    between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index if not exists
  profile_portfolio_skills_unique_idx
  on public.profile_portfolio_skills
    (user_id, lower(trim(tag)));
create table if not exists public.profile_portfolio_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  title text not null check (char_length(trim(title))
    between 1 and 90),
  description text not null default ''
    check (char_length(description) <= 400),
  link text not null default '' check (
    char_length(link) <= 300
    and (link = '' or link ~* '^https?://[^[:space:]]+$')),
  role text not null default ''
    check (char_length(role) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.profile_portfolio_clubs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null
    references public.user_profiles (id) on delete cascade,
  club_slug text not null check (club_slug in (
    'astronomy', 'cipher', 'cybros', 'e-cell', 'finlogue',
    'phoenix', 'qbit', 'tedx', 'aaveg', 'capriccio',
    'eminence', 'fundoo', 'imagination', 'insignia',
    'rendition', 'sankalp', 'vignette', 'badminton',
    'basketball', 'carrom', 'chess', 'cricket', 'football',
    'kabaddi', 'lawn-tennis', 'squash', 'table-tennis',
    'volleyball', 'zenith')),
  role text not null default ''
    check (char_length(role) <= 60),
  created_at timestamptz not null default now()
);
create unique index if not exists
  profile_portfolio_clubs_unique_idx
  on public.profile_portfolio_clubs (user_id, club_slug);
create index if not exists profile_portfolio_skills_user_idx
  on public.profile_portfolio_skills (user_id, created_at);
create index if not exists profile_portfolio_projects_user_idx
  on public.profile_portfolio_projects (user_id, created_at);
create index if not exists profile_portfolio_clubs_user_idx
  on public.profile_portfolio_clubs (user_id, created_at);

create or replace function
  public.people_portfolio_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key = 'people_portfolio_enabled'
      and value = 'false');
$$;
revoke all on function public.people_portfolio_enabled()
  from public, anon, authenticated;

-- Visible to the signed-in viewer: feature on, owner
-- turned visibility on, and neither side blocked the
-- other. Used by RLS policies, so authenticated may
-- execute it; it reveals only a boolean.
create or replace function
  public.people_portfolio_visible(p_owner uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select (select auth.uid()) is not null
    and public.people_portfolio_enabled()
    and exists (select 1 from public.profile_portfolios pf
      where pf.user_id = p_owner and pf.visible)
    and not exists (select 1 from public.user_blocks b
      where (b.blocker_id = (select auth.uid())
             and b.blocked_id = p_owner)
         or (b.blocker_id = p_owner
             and b.blocked_id = (select auth.uid())));
$$;
revoke all on function public.people_portfolio_visible(uuid)
  from public, anon;
grant execute on function public.people_portfolio_visible(uuid)
  to authenticated;

alter table public.profile_portfolios
  enable row level security;
alter table public.profile_portfolio_skills
  enable row level security;
alter table public.profile_portfolio_projects
  enable row level security;
alter table public.profile_portfolio_clubs
  enable row level security;
revoke all on public.profile_portfolios,
  public.profile_portfolio_skills,
  public.profile_portfolio_projects,
  public.profile_portfolio_clubs
  from public, anon, authenticated;
grant select on public.profile_portfolios,
  public.profile_portfolio_skills,
  public.profile_portfolio_projects,
  public.profile_portfolio_clubs to authenticated;
drop policy if exists "Portfolio own or visible"
  on public.profile_portfolios;
create policy "Portfolio own or visible"
  on public.profile_portfolios
  for select to authenticated
  using (user_id = (select auth.uid())
    or public.people_portfolio_visible(user_id));
drop policy if exists "Portfolio skills own or visible"
  on public.profile_portfolio_skills;
create policy "Portfolio skills own or visible"
  on public.profile_portfolio_skills
  for select to authenticated
  using (user_id = (select auth.uid())
    or public.people_portfolio_visible(user_id));
drop policy if exists "Portfolio projects own or visible"
  on public.profile_portfolio_projects;
create policy "Portfolio projects own or visible"
  on public.profile_portfolio_projects
  for select to authenticated
  using (user_id = (select auth.uid())
    or public.people_portfolio_visible(user_id));
drop policy if exists "Portfolio clubs own or visible"
  on public.profile_portfolio_clubs;
create policy "Portfolio clubs own or visible"
  on public.profile_portfolio_clubs
  for select to authenticated
  using (user_id = (select auth.uid())
    or public.people_portfolio_visible(user_id));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
      'profile_portfolios', 'profile_portfolio_skills',
      'profile_portfolio_projects',
      'profile_portfolio_clubs'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public'
                     and tablename = v_table) then
      execute format(
        'alter publication supabase_realtime add table public.%I',
        v_table);
    end if;
  end loop;
end $$;

-- One portfolio by @username. Owner always gets their
-- own (even hidden or feature off, so entries can be
-- deleted); visitors only when visible and unblocked.
create or replace function
  public.people_portfolio(p_username text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := lower(regexp_replace(
    trim(coalesce(p_username, '')), '^@+', ''));
  v_owner uuid;
  v_own boolean;
  v_enabled boolean := public.people_portfolio_enabled();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select p.id into v_owner from public.user_profiles p
   where lower(p.username) = v_name
     and p.is_active = true and p.is_discoverable = true
   limit 1;
  if v_owner is null then
    return jsonb_build_object('enabled', v_enabled,
      'found', false, 'portfolio', null);
  end if;
  v_own := v_owner = v_me;
  if not v_own
      and not public.people_portfolio_visible(v_owner) then
    return jsonb_build_object('enabled', v_enabled,
      'found', true, 'isOwn', false, 'portfolio', null);
  end if;
  return jsonb_build_object(
    'enabled', v_enabled, 'found', true, 'isOwn', v_own,
    'portfolio', jsonb_build_object(
      'headline', coalesce((select pf.headline
        from public.profile_portfolios pf
        where pf.user_id = v_owner), ''),
      'about', coalesce((select pf.about
        from public.profile_portfolios pf
        where pf.user_id = v_owner), ''),
      'visible', coalesce((select pf.visible
        from public.profile_portfolios pf
        where pf.user_id = v_owner), false),
      'skills', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', s.id, 'category', s.category,
            'tag', s.tag)
          order by s.created_at, s.id)
        from public.profile_portfolio_skills s
        where s.user_id = v_owner), '[]'::jsonb),
      'projects', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', pr.id, 'title', pr.title,
            'description', pr.description,
            'link', pr.link, 'role', pr.role)
          order by pr.created_at, pr.id)
        from public.profile_portfolio_projects pr
        where pr.user_id = v_owner), '[]'::jsonb),
      'clubs', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', c.id, 'clubSlug', c.club_slug,
            'role', c.role)
          order by c.created_at, c.id)
        from public.profile_portfolio_clubs c
        where c.user_id = v_owner), '[]'::jsonb)));
end;
$$;
revoke all on function public.people_portfolio(text)
  from public, anon;
grant execute on function public.people_portfolio(text)
  to authenticated;

create or replace function public.save_my_portfolio(
  p_headline text, p_about text, p_visible boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_new boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_enabled() then
    raise exception 'Portfolios are currently turned off';
  end if;
  if char_length(trim(coalesce(p_headline, ''))) > 90
      or char_length(trim(coalesce(p_about, ''))) > 600 then
    raise exception 'Headline or about is too long';
  end if;
  select not exists (select 1
    from public.profile_portfolios where user_id = v_me)
    into v_new;
  insert into public.profile_portfolios
    (user_id, headline, about, visible)
  values (v_me, trim(coalesce(p_headline, '')),
    trim(coalesce(p_about, '')),
    coalesce(p_visible, false))
  on conflict (user_id) do update
    set headline = excluded.headline,
        about = excluded.about,
        visible = excluded.visible,
        updated_at = now();
  perform public.bump_lifetime_stat(
    'people_portfolio_saves');
  perform public.bump_daily_stat('people_portfolio_saves');
  if v_new then
    perform public.bump_lifetime_stat(
      'people_portfolios_created');
    perform public.bump_daily_stat(
      'people_portfolios_created');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_my_portfolio(text, text, boolean)
  from public, anon;
grant execute on function
  public.save_my_portfolio(text, text, boolean)
  to authenticated;

create or replace function public.save_my_portfolio_skill(
  p_id uuid, p_category text, p_tag text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_tag text := trim(coalesce(p_tag, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_enabled() then
    raise exception 'Portfolios are currently turned off';
  end if;
  if p_category not in ('Programming', 'Design', 'Music',
      'Sports', 'Writing', 'Speaking', 'Organising',
      'Other')
      or char_length(v_tag) not between 1 and 40 then
    raise exception 'Pick a category and a short skill';
  end if;
  if exists (select 1 from public.profile_portfolio_skills s
      where s.user_id = v_me
        and lower(trim(s.tag)) = lower(v_tag)
        and (p_id is null or s.id <> p_id)) then
    raise exception 'That skill is already on your portfolio';
  end if;
  if p_id is null then
    if (select count(*) from public.profile_portfolio_skills
        where user_id = v_me) >= 30 then
      raise exception 'Skill limit reached';
    end if;
    insert into public.profile_portfolio_skills
      (user_id, category, tag)
    values (v_me, p_category, v_tag);
    perform public.bump_lifetime_stat(
      'people_portfolio_skills_added');
    perform public.bump_daily_stat(
      'people_portfolio_skills_added');
  else
    update public.profile_portfolio_skills
       set category = p_category, tag = v_tag
     where id = p_id and user_id = v_me;
    if not found then
      raise exception 'Skill not found';
    end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_my_portfolio_skill(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_my_portfolio_skill(uuid, text, text)
  to authenticated;

create or replace function public.save_my_portfolio_project(
  p_id uuid, p_title text, p_description text,
  p_link text, p_role text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_title text := trim(coalesce(p_title, ''));
  v_link text := trim(coalesce(p_link, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_enabled() then
    raise exception 'Portfolios are currently turned off';
  end if;
  if char_length(v_title) not between 1 and 90
      or char_length(trim(coalesce(p_description, ''))) > 400
      or char_length(trim(coalesce(p_role, ''))) > 60 then
    raise exception 'Project title, description or role is too long';
  end if;
  if v_link <> ''
      and (char_length(v_link) > 300
        or v_link !~* '^https?://[^[:space:]]+$') then
    raise exception 'Project links must start with http:// or https://';
  end if;
  if p_id is null then
    if (select count(*)
        from public.profile_portfolio_projects
        where user_id = v_me) >= 20 then
      raise exception 'Project limit reached';
    end if;
    insert into public.profile_portfolio_projects
      (user_id, title, description, link, role)
    values (v_me, v_title,
      trim(coalesce(p_description, '')), v_link,
      trim(coalesce(p_role, '')));
    perform public.bump_lifetime_stat(
      'people_portfolio_projects_added');
    perform public.bump_daily_stat(
      'people_portfolio_projects_added');
  else
    update public.profile_portfolio_projects
       set title = v_title,
           description = trim(coalesce(p_description, '')),
           link = v_link,
           role = trim(coalesce(p_role, '')),
           updated_at = now()
     where id = p_id and user_id = v_me;
    if not found then
      raise exception 'Project not found';
    end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.save_my_portfolio_project(
  uuid, text, text, text, text) from public, anon;
grant execute on function public.save_my_portfolio_project(
  uuid, text, text, text, text) to authenticated;

create or replace function public.save_my_portfolio_club(
  p_id uuid, p_club_slug text, p_role text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_enabled() then
    raise exception 'Portfolios are currently turned off';
  end if;
  if char_length(trim(coalesce(p_role, ''))) > 60 then
    raise exception 'Club role is too long';
  end if;
  if exists (select 1 from public.profile_portfolio_clubs c
      where c.user_id = v_me and c.club_slug = p_club_slug
        and (p_id is null or c.id <> p_id)) then
    raise exception 'That club is already on your portfolio';
  end if;
  if p_id is null then
    insert into public.profile_portfolio_clubs
      (user_id, club_slug, role)
    values (v_me, p_club_slug,
      trim(coalesce(p_role, '')));
    perform public.bump_lifetime_stat(
      'people_portfolio_clubs_added');
    perform public.bump_daily_stat(
      'people_portfolio_clubs_added');
  else
    update public.profile_portfolio_clubs
       set club_slug = p_club_slug,
           role = trim(coalesce(p_role, ''))
     where id = p_id and user_id = v_me;
    if not found then
      raise exception 'Club entry not found';
    end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.save_my_portfolio_club(uuid, text, text)
  from public, anon;
grant execute on function
  public.save_my_portfolio_club(uuid, text, text)
  to authenticated;

-- Delete own entry; works even when the feature is off.
create or replace function
  public.delete_my_portfolio_entry(p_kind text, p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer := 0;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if p_kind = 'skill' then
    delete from public.profile_portfolio_skills
     where id = p_id and user_id = v_me;
  elsif p_kind = 'project' then
    delete from public.profile_portfolio_projects
     where id = p_id and user_id = v_me;
  elsif p_kind = 'club' then
    delete from public.profile_portfolio_clubs
     where id = p_id and user_id = v_me;
  else
    raise exception 'Unknown entry kind';
  end if;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception 'Entry not found';
  end if;
  perform public.bump_lifetime_stat(
    'people_portfolio_entries_deleted');
  perform public.bump_daily_stat(
    'people_portfolio_entries_deleted');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.delete_my_portfolio_entry(text, uuid)
  from public, anon;
grant execute on function
  public.delete_my_portfolio_entry(text, uuid)
  to authenticated;

-- Search visible portfolios by skill or project text.
-- Blocked pairs and hidden portfolios never match; the
-- query itself is never recorded, only a use count.
create or replace function
  public.search_people_portfolios(p_query text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_query text := trim(coalesce(p_query, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not public.people_portfolio_enabled()
      or char_length(v_query) < 2 then
    return jsonb_build_object('enabled',
      public.people_portfolio_enabled(),
      'results', '[]'::jsonb);
  end if;
  perform public.bump_lifetime_stat(
    'people_portfolio_searches');
  perform public.bump_daily_stat(
    'people_portfolio_searches');
  return jsonb_build_object('enabled', true, 'results',
    coalesce((
      select jsonb_agg(row order by row ->> 'username')
      from (
        select jsonb_build_object(
            'username', p.username,
            'headline', pf.headline,
            'match', coalesce(
              (select s.tag
                 from public.profile_portfolio_skills s
                where s.user_id = p.id
                  and (s.tag ilike '%' || v_query || '%'
                    or s.category ilike
                      '%' || v_query || '%')
                order by s.created_at limit 1),
              (select pr.title
                 from public.profile_portfolio_projects pr
                where pr.user_id = p.id
                  and (pr.title ilike '%' || v_query || '%'
                    or pr.description ilike
                      '%' || v_query || '%'
                    or pr.role ilike
                      '%' || v_query || '%')
                order by pr.created_at limit 1))) as row
          from public.user_profiles p
          join public.profile_portfolios pf
            on pf.user_id = p.id and pf.visible
         where p.id <> v_me
           and p.is_active = true
           and p.is_discoverable = true
           and public.people_portfolio_visible(p.id)
           and (exists (
                  select 1
                    from public.profile_portfolio_skills s
                   where s.user_id = p.id
                     and (s.tag ilike '%' || v_query || '%'
                       or s.category ilike
                         '%' || v_query || '%'))
             or exists (
                  select 1
                    from public.profile_portfolio_projects pr
                   where pr.user_id = p.id
                     and (pr.title ilike
                           '%' || v_query || '%'
                       or pr.description ilike
                           '%' || v_query || '%'
                       or pr.role ilike
                           '%' || v_query || '%')))) matched),
      '[]'::jsonb));
end;
$$;
revoke all on function public.search_people_portfolios(text)
  from public, anon;
grant execute on function public.search_people_portfolios(text)
  to authenticated;

create or replace function
  public.admin_people_portfolio_stats()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peoplePortfoliosVisibleNow', (select count(*)
      from public.profile_portfolios where visible),
    'peoplePortfoliosNow', (select count(*)
      from public.profile_portfolios),
    'peoplePortfoliosCreated', public.lifetime_stat(
      'people_portfolios_created'),
    'peoplePortfoliosCreatedToday', public.daily_stat(
      'people_portfolios_created'),
    'peoplePortfolioSaves', public.lifetime_stat(
      'people_portfolio_saves'),
    'peoplePortfolioSavesToday', public.daily_stat(
      'people_portfolio_saves'),
    'peoplePortfolioSkillsAdded', public.lifetime_stat(
      'people_portfolio_skills_added'),
    'peoplePortfolioProjectsAdded', public.lifetime_stat(
      'people_portfolio_projects_added'),
    'peoplePortfolioClubsAdded', public.lifetime_stat(
      'people_portfolio_clubs_added'),
    'peoplePortfolioEntriesDeleted', public.lifetime_stat(
      'people_portfolio_entries_deleted'),
    'peoplePortfolioSearches', public.lifetime_stat(
      'people_portfolio_searches'),
    'peoplePortfolioSearchesToday', public.daily_stat(
      'people_portfolio_searches'));
end;
$$;
revoke all on function public.admin_people_portfolio_stats()
  from public, anon;
grant execute on function public.admin_people_portfolio_stats()
  to authenticated;

create or replace function
  public.laundry_slot_date_filter_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select public.laundry_slot_booking_enabled()
    and not exists (select 1 from public.site_settings
      where key = 'laundry_slot_date_filter_enabled'
        and value = 'false');
$$;
revoke all on function
  public.laundry_slot_date_filter_enabled()
  from public, anon, authenticated;

-- Count one date filter use; never the choice.
create or replace function
  public.record_laundry_slot_date_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null
      or not public.laundry_slot_date_filter_enabled() then
    return jsonb_build_object('ok', false);
  end if;
  perform public.bump_lifetime_stat(
    'laundry_slot_date_filter_uses');
  perform public.bump_daily_stat(
    'laundry_slot_date_filter_uses');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function
  public.record_laundry_slot_date_filter()
  from public, anon;
grant execute on function
  public.record_laundry_slot_date_filter()
  to authenticated;

create or replace function
  public.admin_laundry_slot_date_filter_stats()
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'laundrySlotDateFilterUses', public.lifetime_stat(
      'laundry_slot_date_filter_uses'),
    'laundrySlotDateFilterUsesToday', public.daily_stat(
      'laundry_slot_date_filter_uses'));
end;
$$;
revoke all on function
  public.admin_laundry_slot_date_filter_stats()
  from public, anon;
grant execute on function
  public.admin_laundry_slot_date_filter_stats()
  to authenticated;

-- Slot booking panel read gains dateFilterEnabled
-- (v589 SMALL); otherwise identical to v588.
create or replace function
  public.my_laundry_slot_bookings(
    p_count_view boolean default true)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_enabled boolean := public.laundry_slot_booking_enabled();
  v_staff boolean := public.laundry_slot_staff();
  v_today date := public.laundry_slot_today();
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if v_enabled and coalesce(p_count_view, true) then
    perform public.bump_lifetime_stat(
      'laundry_slot_booking_views');
    perform public.bump_daily_stat(
      'laundry_slot_booking_views');
  end if;
  return jsonb_build_object(
    'enabled', v_enabled,
    'dateFilterEnabled',
      public.laundry_slot_date_filter_enabled(),
    'isStaff', v_staff,
    'today', v_today,
    'myBooking', (
      select jsonb_build_object(
          'id', b.id, 'date', b.slot_date,
          'slotId', b.slot_id, 'loadType', b.load_type,
          'status', b.status, 'mine', true,
          'position', (
            select count(*) from public.laundry_slot_bookings q
            where q.slot_date = b.slot_date
              and q.slot_id = b.slot_id
              and q.status = case
                when b.status = 'waitlisted'
                  then 'waitlisted' else q.status end
              and (b.status = 'waitlisted'
                   or q.status in ('booked', 'started'))
              and (q.created_at, q.id) <= (b.created_at, b.id)))
      from public.laundry_slot_bookings b
      where b.user_id = v_me
        and b.status in ('booked', 'waitlisted', 'started')
      limit 1),
    'availability', coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', d.day, 'slotId', s.slot_id,
          'booked', (select count(*)
            from public.laundry_slot_bookings b
            where b.slot_date = d.day
              and b.slot_id = s.slot_id
              and b.status in ('booked', 'started')),
          'waitlisted', (select count(*)
            from public.laundry_slot_bookings b
            where b.slot_date = d.day
              and b.slot_id = s.slot_id
              and b.status = 'waitlisted'))
        order by d.day, s.slot_id)
      from generate_series(v_today, v_today + 6,
             interval '1 day') as d(day)
      cross join (values ('07:00'), ('09:00'), ('11:00'),
        ('14:00'), ('16:00'), ('18:00'), ('20:00'))
        as s(slot_id)),
      '[]'::jsonb),
    'queue', case when not v_staff then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', b.id, 'date', b.slot_date,
            'slotId', b.slot_id, 'loadType', b.load_type,
            'status', b.status,
            'username', coalesce(p.username, ''),
            'mine', b.user_id = v_me)
          order by b.slot_date, b.slot_id,
            b.created_at, b.id)
        from public.laundry_slot_bookings b
        join public.user_profiles p on p.id = b.user_id
        where b.slot_date between v_today and v_today + 6
          and b.status in ('booked', 'waitlisted', 'started')),
        '[]'::jsonb) end);
end;
$$;
revoke all on function
  public.my_laundry_slot_bookings(boolean)
  from public, anon;
grant execute on function
  public.my_laundry_slot_bookings(boolean)
  to authenticated;
