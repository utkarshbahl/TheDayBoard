-- Placements personal tracker (v416 BIG) + People online-only
-- filter (v416 SMALL). The tracker is own-only: each person keeps
-- their own companies applied to and their status; nobody else can
-- read it and no counts are public. The online filter is count-only:
-- the record RPC bumps counters, never who was searched.

insert into public.site_settings (key, value) values
  ('placements_tracker_enabled', 'true'),
  ('people_online_filter_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.placement_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company text not null check (char_length(trim(company)) between 1 and 80),
  status text not null check (status in
    ('Applied', 'Shortlisted', 'Interview', 'Offer', 'Rejected',
     'Withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists placement_applications_user_company_idx
  on public.placement_applications (user_id, lower(trim(company)));
create index if not exists placement_applications_user_idx
  on public.placement_applications (user_id, updated_at desc, created_at desc);
alter table public.placement_applications enable row level security;
revoke all on public.placement_applications
  from public, anon, authenticated;

create table if not exists public.placement_tracker_daily (
  day date primary key,
  adds bigint not null default 0 check (adds >= 0),
  updates bigint not null default 0 check (updates >= 0)
);
alter table public.placement_tracker_daily enable row level security;
revoke all on public.placement_tracker_daily
  from public, anon, authenticated;

create table if not exists public.people_online_filter_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.people_online_filter_daily enable row level security;
revoke all on public.people_online_filter_daily
  from public, anon, authenticated;

create or replace function public.add_placement_application(
  p_company text, p_status text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_company text := trim(coalesce(p_company, ''));
  v_status text := trim(coalesce(p_status, ''));
  v_row public.placement_applications%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_tracker_enabled'
               and value = 'false') then
    raise exception 'Placements tracker is currently turned off';
  end if;
  if char_length(v_company) < 1 or char_length(v_company) > 80 then
    raise exception 'Enter a company name';
  end if;
  if v_status not in ('Applied', 'Shortlisted', 'Interview', 'Offer',
                      'Rejected', 'Withdrawn') then
    raise exception 'Pick a status';
  end if;
  insert into public.placement_applications (user_id, company, status)
  values (v_me, v_company, v_status)
  returning * into v_row;
  insert into public.placement_tracker_daily (day, adds)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set adds = public.placement_tracker_daily.adds + 1;
  perform public.bump_lifetime_stat('placement_applications_added');
  return jsonb_build_object('id', v_row.id, 'company', v_row.company,
    'status', v_row.status);
end;
$$;
revoke all on function public.add_placement_application(text, text)
  from public, anon;
grant execute on function public.add_placement_application(text, text)
  to authenticated;

create or replace function public.update_placement_application_status(
  p_id uuid, p_status text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_status text := trim(coalesce(p_status, ''));
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'placements_tracker_enabled'
               and value = 'false') then
    raise exception 'Placements tracker is currently turned off';
  end if;
  if v_status not in ('Applied', 'Shortlisted', 'Interview', 'Offer',
                      'Rejected', 'Withdrawn') then
    raise exception 'Pick a status';
  end if;
  update public.placement_applications
     set status = v_status, updated_at = now()
   where id = p_id and user_id = v_me;
  if not found then return; end if;
  insert into public.placement_tracker_daily (day, updates)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set updates = public.placement_tracker_daily.updates + 1;
  perform public.bump_lifetime_stat('placement_application_updates');
end;
$$;
revoke all on function
  public.update_placement_application_status(uuid, text)
  from public, anon;
grant execute on function
  public.update_placement_application_status(uuid, text)
  to authenticated;

-- Removing your own entry always works, even if the tracker is off.
create or replace function public.delete_placement_application(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.placement_applications
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_placement_application(uuid)
  from public, anon;
grant execute on function public.delete_placement_application(uuid)
  to authenticated;

-- Only the caller's own entries, most recently updated first, all.
create or replace function public.my_placement_applications()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object('entries', coalesce((
    select jsonb_agg(entry order by updated_at desc, created_at desc)
    from (
      select updated_at, created_at, jsonb_build_object(
        'id', id, 'company', company, 'status', status) as entry
      from public.placement_applications where user_id = v_me) page),
    '[]'::jsonb));
end;
$$;
revoke all on function public.my_placement_applications()
  from public, anon;
grant execute on function public.my_placement_applications()
  to authenticated;

create or replace function public.admin_placement_tracker_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'placementTrackerUsers', (select count(distinct user_id)
      from public.placement_applications),
    'placementTrackerEntries', (select count(*)
      from public.placement_applications),
    'placementApplicationsAdded',
      public.lifetime_stat('placement_applications_added'),
    'placementApplicationsAddedToday', coalesce((select adds
      from public.placement_tracker_daily where day = ist_today), 0),
    'placementApplicationUpdates',
      public.lifetime_stat('placement_application_updates'),
    'placementApplicationUpdatesToday', coalesce((select updates
      from public.placement_tracker_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_placement_tracker_stats()
  from public, anon;
grant execute on function public.admin_placement_tracker_stats()
  to authenticated;

create or replace function public.record_people_online_filter()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'people_online_filter_enabled'
               and value = 'false') then
    raise exception 'Online-only filter is currently turned off';
  end if;
  insert into public.people_online_filter_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.people_online_filter_daily.uses + 1;
  perform public.bump_lifetime_stat('people_online_filter_uses');
end;
$$;
revoke all on function public.record_people_online_filter()
  from public, anon;
grant execute on function public.record_people_online_filter()
  to authenticated;

create or replace function public.admin_people_online_filter_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleOnlineFilterUses',
      public.lifetime_stat('people_online_filter_uses'),
    'peopleOnlineFilterUsesToday', coalesce((select uses
      from public.people_online_filter_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_people_online_filter_stats()
  from public, anon;
grant execute on function public.admin_people_online_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
