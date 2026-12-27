-- Placements personal application diary (v534 BIG) + Clubs
-- copy club diary (v534 SMALL). The diary is own-only and
-- private: a timeline per company (applied/test/interview/
-- offer/rejected with dates, notes and a next step), a
-- weekly summary and a next-step line, deepening the
-- personal tracker. Nobody else sees it, no public counts,
-- and Admin sees counts only, never company, stage, note or
-- next-step text. Copy club diary is clipboard-only on the
-- device; only counts of copies and entries in them are
-- recorded (clamped to the caller's real entries), never
-- clubs, notes or roles. Lifetime counters only grow.

insert into public.site_settings (key, value) values
  ('placements_application_diary_enabled', 'true'),
  ('clubs_diary_copy_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('placement_diary_logged', 0),
  ('placement_diary_edits', 0),
  ('placement_diary_deletes', 0),
  ('placement_diary_views', 0),
  ('clubs_diary_copies', 0),
  ('clubs_diary_copy_entries', 0)
on conflict (stat_key) do nothing;

create table if not exists public.placement_application_diary (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  company text not null
    check (char_length(trim(company)) between 1 and 80),
  stage text not null check (stage in
    ('Applied', 'Test', 'Interview', 'Offer', 'Rejected')),
  entry_date date not null,
  note text check (note is null
                   or char_length(note) between 1 and 500),
  next_step text check (next_step is null
                        or char_length(next_step) between 1 and 200),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
-- clock_timestamp so same-day steps keep their real order.
alter table public.placement_application_diary
  alter column created_at set default clock_timestamp();
create index if not exists placement_application_diary_user_idx
  on public.placement_application_diary
    (user_id, entry_date desc, created_at desc);
alter table public.placement_application_diary
  enable row level security;
revoke all on public.placement_application_diary
  from public, anon, authenticated;

-- Own diary entries, newest first, with own weekly summary
-- (Mon-Sun IST; active/offers/rejected from each company's
-- latest step), the next-step line, and own tracked
-- companies as suggestions. Off returns enabled=false.
create or replace function public.my_placement_application_diary(
  p_limit integer default 20, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_week date := date_trunc('week',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_application_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null,
      'trackedCompanies', '[]'::jsonb);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('placement_diary_views');
    perform public.bump_daily_stat('placement_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'total', (select count(*)
              from public.placement_application_diary
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'company', e.company,
               'stage', e.stage, 'date', e.entry_date,
               'note', e.note, 'nextStep', e.next_step,
               'createdAt', e.created_at)
             order by e.entry_date desc, e.created_at desc)
      from (select * from public.placement_application_diary
            where user_id = v_me
            order by entry_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'trackedCompanies', coalesce((
      select jsonb_agg(company order by company)
      from public.placement_applications where user_id = v_me),
      '[]'::jsonb),
    'summary', (
      with latest as (
        select distinct on (lower(trim(company)))
          company, stage, entry_date, next_step
        from public.placement_application_diary
        where user_id = v_me
        order by lower(trim(company)), entry_date desc,
                 created_at desc)
      select jsonb_build_object(
        'weekEntries', (select count(*)
          from public.placement_application_diary
          where user_id = v_me and entry_date >= v_week
            and entry_date < v_week + interval '7 days'),
        'total', (select count(*)
          from public.placement_application_diary
          where user_id = v_me),
        'companies', (select count(*) from latest),
        'activeCompanies', (select count(*) from latest
          where stage not in ('Offer', 'Rejected')),
        'offers', (select count(*) from latest
          where stage = 'Offer'),
        'rejected', (select count(*) from latest
          where stage = 'Rejected'),
        'nextCompany', (select company from latest
          where stage not in ('Offer', 'Rejected')
            and next_step is not null
          order by entry_date desc, company limit 1),
        'nextStep', (select next_step from latest
          where stage not in ('Offer', 'Rejected')
            and next_step is not null
          order by entry_date desc, company limit 1))));
end;
$$;
revoke all on function
  public.my_placement_application_diary(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_placement_application_diary(integer, integer, boolean)
  to authenticated;

-- Log a new own diary step, or edit an own entry when p_id
-- is given. Off blocks saving.
create or replace function
  public.save_placement_application_diary_entry(
  p_id uuid default null, p_company text default '',
  p_stage text default '', p_date date default null,
  p_note text default null, p_next_step text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_company text := regexp_replace(trim(coalesce(p_company, '')),
                                   '\s+', ' ', 'g');
  v_note text := nullif(regexp_replace(
    trim(coalesce(p_note, '')), '\s+', ' ', 'g'), '');
  v_next text := nullif(regexp_replace(
    trim(coalesce(p_next_step, '')), '\s+', ' ', 'g'), '');
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_application_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false, 'enabled', false);
  end if;
  if char_length(v_company) not between 1 and 80
     or p_stage not in
       ('Applied', 'Test', 'Interview', 'Offer', 'Rejected')
     or (v_note is not null and char_length(v_note) > 500)
     or (v_next is not null and char_length(v_next) > 200)
     or p_date is null
     or p_date > (now() at time zone 'Asia/Kolkata')::date + 366
     or p_date < (now() at time zone 'Asia/Kolkata')::date - 3660 then
    return jsonb_build_object('ok', false);
  end if;
  if p_id is not null then
    update public.placement_application_diary
    set company = v_company, stage = p_stage,
        entry_date = p_date, note = v_note,
        next_step = v_next, updated_at = now()
    where id = p_id and user_id = v_me
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('ok', false);
    end if;
    perform public.bump_lifetime_stat('placement_diary_edits');
    perform public.bump_daily_stat('placement_diary_edits');
    return jsonb_build_object('ok', true, 'id', v_id, 'edited', true);
  end if;
  insert into public.placement_application_diary
    (user_id, company, stage, entry_date, note, next_step)
  values (v_me, v_company, p_stage, p_date, v_note, v_next)
  returning id into v_id;
  perform public.bump_lifetime_stat('placement_diary_logged');
  perform public.bump_daily_stat('placement_diary_logged');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function
  public.save_placement_application_diary_entry(
    uuid, text, text, date, text, text) from public, anon;
grant execute on function
  public.save_placement_application_diary_entry(
    uuid, text, text, date, text, text) to authenticated;

-- Delete an own entry. Always works, even when off; only a
-- real delete is counted.
create or replace function
  public.delete_placement_application_diary_entry(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_deleted integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.placement_application_diary
  where id = p_id and user_id = v_me;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    perform public.bump_lifetime_stat('placement_diary_deletes');
    perform public.bump_daily_stat('placement_diary_deletes');
  end if;
  return jsonb_build_object('ok', v_deleted > 0);
end;
$$;
revoke all on function
  public.delete_placement_application_diary_entry(uuid)
  from public, anon;
grant execute on function
  public.delete_placement_application_diary_entry(uuid)
  to authenticated;

create or replace function
  public.admin_placement_application_diary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementDiaryPeopleNow', (select count(distinct user_id)
      from public.placement_application_diary),
    'placementDiaryEntriesNow', (select count(*)
      from public.placement_application_diary),
    'placementDiaryLogged',
      public.lifetime_stat('placement_diary_logged'),
    'placementDiaryLoggedToday',
      public.daily_stat('placement_diary_logged'),
    'placementDiaryEdits',
      public.lifetime_stat('placement_diary_edits'),
    'placementDiaryDeletes',
      public.lifetime_stat('placement_diary_deletes'),
    'placementDiaryViews',
      public.lifetime_stat('placement_diary_views'),
    'placementDiaryViewsToday',
      public.daily_stat('placement_diary_views'));
end;
$$;
revoke all on function
  public.admin_placement_application_diary_stats()
  from public, anon;
grant execute on function
  public.admin_placement_application_diary_stats()
  to authenticated;

-- Same as v533, plus copyEnabled for Copy club diary.
create or replace function public.my_club_diary(
  p_limit integer default 10, p_offset integer default 0,
  p_count_view boolean default false)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_month date := date_trunc('month',
    (now() at time zone 'Asia/Kolkata'))::date;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'clubs_diary_enabled'
               and value = 'false') then
    return jsonb_build_object('enabled', false,
      'copyEnabled', false, 'total', 0,
      'entries', '[]'::jsonb, 'summary', null);
  end if;
  if coalesce(p_count_view, false) then
    perform public.bump_lifetime_stat('clubs_diary_views');
    perform public.bump_daily_stat('clubs_diary_views');
  end if;
  return jsonb_build_object(
    'enabled', true,
    'copyEnabled', not exists (select 1 from public.site_settings
      where key = 'clubs_diary_copy_enabled'
        and value = 'false'),
    'total', (select count(*) from public.club_diary_entries
              where user_id = v_me),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'clubSlug', e.club_slug,
               'date', e.entry_date, 'note', e.note,
               'role', e.role)
             order by e.entry_date desc, e.created_at desc)
      from (select * from public.club_diary_entries
            where user_id = v_me
            order by entry_date desc, created_at desc
            limit v_limit offset v_offset) e),
      '[]'::jsonb),
    'summary', jsonb_build_object(
      'monthEntries', (select count(*)
                      from public.club_diary_entries
                      where user_id = v_me
                        and entry_date >= v_month
                        and entry_date < v_month + interval '1 month'),
      'total', (select count(*) from public.club_diary_entries
                where user_id = v_me),
      'clubsLogged', (select count(distinct club_slug)
                      from public.club_diary_entries
                      where user_id = v_me),
      'lastDate', (select max(entry_date)
                   from public.club_diary_entries
                   where user_id = v_me),
      'mostClubSlug', (select club_slug
                   from public.club_diary_entries
                   where user_id = v_me
                   group by club_slug
                   order by count(*) desc, max(entry_date) desc,
                            club_slug
                   limit 1),
      'mostClubCount', coalesce((
        select count(*) from public.club_diary_entries
        where user_id = v_me
        group by club_slug order by count(*) desc limit 1), 0)));
end;
$$;
revoke all on function
  public.my_club_diary(integer, integer, boolean)
  from public, anon;
grant execute on function
  public.my_club_diary(integer, integer, boolean)
  to authenticated;

-- Count-only: a club diary was copied; entries clamped to
-- the caller's real entries, never clubs, notes or roles.
create or replace function public.record_clubs_diary_copy(
  p_entries integer default 0)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_real integer;
begin
  if v_me is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('clubs_diary_enabled',
                           'clubs_diary_copy_enabled')
               and value = 'false') then
    return;
  end if;
  select count(*) into v_real from public.club_diary_entries
  where user_id = v_me;
  if v_real = 0 then return; end if;
  perform public.bump_lifetime_stat('clubs_diary_copies');
  perform public.bump_daily_stat('clubs_diary_copies');
  perform public.bump_lifetime_stat(
    'clubs_diary_copy_entries',
    least(greatest(coalesce(p_entries, 0), 0), v_real));
end;
$$;
revoke all on function public.record_clubs_diary_copy(integer)
  from public, anon;
grant execute on function public.record_clubs_diary_copy(integer)
  to authenticated;

create or replace function public.admin_clubs_diary_copy_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'clubsDiaryCopies',
      public.lifetime_stat('clubs_diary_copies'),
    'clubsDiaryCopiesToday',
      public.daily_stat('clubs_diary_copies'),
    'clubsDiaryCopyEntries',
      public.lifetime_stat('clubs_diary_copy_entries'));
end;
$$;
revoke all on function public.admin_clubs_diary_copy_stats()
  from public, anon;
grant execute on function public.admin_clubs_diary_copy_stats()
  to authenticated;

notify pgrst, 'reload schema';
