-- Run this in Supabase SQL Editor after supabase-migration-admin-controls.sql.
-- Privacy-safe social & admin upgrade:
-- 1. Granular Hide-Tabs support (study, study-board, countdowns, eateries)
-- 2. Private account-synced Study Timer + anonymous aggregate Campus Study Pulse (no user broadcasts or lists)
-- 3. Private account-synced "Days to a Date" Countdowns (no global user broadcasts)
-- 4. Exact @username-only lookup (lookup_profile_by_username) gated by user_profiles.is_discoverable
-- 5. Signed-in website fetch / auto-signin Access Logs (user_access_logs)
-- 6. Admin promotion/demotion by Gmail (admin_set_user_role)

-- Drop older open-ended list/broadcast RPCs if they were previously created
drop function if exists public.get_study_board();
drop function if exists public.get_shared_countdowns();
drop function if exists public.get_public_profiles(text);

-- 1. Section visibility & traffic path check constraints
alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;

alter table public.site_section_visibility
  add constraint site_section_visibility_section_key_check
  check (section_key in (
    'laundry',
    'mess',
    'bus',
    'curriculum',
    'placements',
    'campus-map',
    'clubs',
    'surveys',
    'eateries',
    'study',
    'study-board',
    'countdowns',
    'ai-chat',
    'auth'
  ));

insert into public.site_section_visibility (section_key, is_public)
values
  ('eateries', true),
  ('study', true),
  ('study-board', true),
  ('countdowns', true)
on conflict (section_key) do nothing;

alter table public.site_page_views
  drop constraint if exists site_page_views_page_path_check;

alter table public.site_page_views
  add constraint site_page_views_page_path_check
  check (page_path in (
    '/',
    '/laundry',
    '/mess-menu',
    '/bus-timings',
    '/campus-map',
    '/curriculum',
    '/placements',
    '/clubs',
    '/surveys',
    '/eateries',
    '/profile',
    '/study'
  ));

-- 2. Allow users to opt out of exact @username lookup
alter table public.user_profiles
  add column if not exists is_discoverable boolean not null default true;

-- 3. Private Account-Synced Study Sessions + Anonymous Aggregate Pulse
create table if not exists public.study_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  subject text not null default 'Focused study',
  is_studying boolean not null default false,
  is_public boolean not null default true,
  session_minutes integer not null default 25 check (session_minutes between 1 and 240),
  started_at timestamptz,
  total_minutes_today integer not null default 0 check (total_minutes_today >= 0),
  total_minutes_all integer not null default 0 check (total_minutes_all >= 0),
  last_session_date date not null default current_date,
  updated_at timestamptz not null default now()
);

alter table public.study_sessions enable row level security;

drop policy if exists "Users can manage their own study session" on public.study_sessions;
create policy "Users can manage their own study session"
on public.study_sessions for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

grant select, insert, update on public.study_sessions to authenticated;

create or replace function public.log_study_minutes(
  p_minutes integer,
  p_subject text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  mins integer := greatest(1, least(coalesce(p_minutes, 25), 240));
  clean_subject text := nullif(left(trim(coalesce(p_subject, '')), 60), '');
  today_total integer;
  all_total integer;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  insert into public.study_sessions (
    user_id,
    subject,
    is_studying,
    total_minutes_today,
    total_minutes_all,
    last_session_date,
    updated_at
  )
  values (
    uid,
    coalesce(clean_subject, 'Focused study'),
    false,
    mins,
    mins,
    current_date,
    now()
  )
  on conflict (user_id) do update set
    subject = coalesce(clean_subject, public.study_sessions.subject),
    is_studying = false,
    started_at = null,
    total_minutes_today = case
      when public.study_sessions.last_session_date = current_date
        then public.study_sessions.total_minutes_today + mins
      else mins
    end,
    total_minutes_all = public.study_sessions.total_minutes_all + mins,
    last_session_date = current_date,
    updated_at = now()
  returning total_minutes_today, total_minutes_all into today_total, all_total;

  return jsonb_build_object(
    'total_minutes_today', today_total,
    'total_minutes_all', all_total
  );
end;
$$;

revoke all on function public.log_study_minutes(integer, text) from public;
grant execute on function public.log_study_minutes(integer, text) to authenticated;

-- Anonymous aggregate count only (no usernames, no photos, no user-typed text)
create or replace function public.get_study_pulse()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  studying_now integer := 0;
  minutes_today integer := 0;
begin
  select
    count(*) filter (
      where s.is_public = true
        and s.is_studying = true
        and s.started_at is not null
        and s.started_at > now() - interval '4 hours'
    )::integer,
    coalesce(sum(case when s.is_public = true and s.last_session_date = current_date then s.total_minutes_today else 0 end), 0)::integer
  into studying_now, minutes_today
  from public.study_sessions as s
  join public.user_profiles as p
    on p.id = s.user_id
  where p.is_active = true;

  return jsonb_build_object(
    'studying_now', coalesce(studying_now, 0),
    'total_minutes_today', coalesce(minutes_today, 0)
  );
end;
$$;

revoke all on function public.get_study_pulse() from public;
grant execute on function public.get_study_pulse() to authenticated, anon;

-- 4. Private Account-Synced "Days to a Date" Countdowns
create table if not exists public.user_countdowns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  target_date date not null,
  category text not null default 'exam' check (category in ('exam', 'deadline', 'break', 'event')),
  is_shared boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists user_countdowns_user_date_idx
  on public.user_countdowns (user_id, target_date asc);

alter table public.user_countdowns enable row level security;

drop policy if exists "Users can manage their own countdowns" on public.user_countdowns;
create policy "Users can manage their own countdowns"
on public.user_countdowns for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.user_countdowns to authenticated;

-- 5. Exact @username-only Profile Lookup (authenticated only, exact match only, no listing/enumeration)
create or replace function public.lookup_profile_by_username(p_username text)
returns table (
  id uuid,
  display_name text,
  username text,
  avatar_url text,
  total_minutes_today integer,
  total_minutes_all integer,
  is_studying boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required to look up a username.';
  end if;

  if char_length(normalized) < 3 or char_length(normalized) > 24 then
    return;
  end if;

  return query
  select
    p.id,
    coalesce(nullif(trim(p.display_name), ''), p.username)::text as display_name,
    p.username::text,
    p.avatar_url::text,
    case
      when coalesce(s.is_public, false) = true and s.last_session_date = current_date
        then s.total_minutes_today
      else null
    end::integer as total_minutes_today,
    case
      when coalesce(s.is_public, false) = true
        then s.total_minutes_all
      else null
    end::integer as total_minutes_all,
    case
      when coalesce(s.is_public, false) = true
        and s.is_studying = true
        and s.started_at is not null
        and s.started_at > now() - interval '4 hours'
        then true
      else false
    end::boolean as is_studying
  from public.user_profiles as p
  left join public.study_sessions as s
    on s.user_id = p.id
  where lower(p.username) = normalized
    and p.is_active = true
    and p.is_discoverable = true
  limit 1;
end;
$$;

revoke all on function public.lookup_profile_by_username(text) from public;
grant execute on function public.lookup_profile_by_username(text) to authenticated;

-- 6. Website Fetch / Auto-Sign-In Access Logs
create table if not exists public.user_access_logs (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  page_path text not null,
  session_id text,
  created_at timestamptz not null default now()
);

create index if not exists user_access_logs_created_idx
  on public.user_access_logs (created_at desc);

create index if not exists user_access_logs_user_created_idx
  on public.user_access_logs (user_id, created_at desc);

alter table public.user_access_logs enable row level security;

create or replace function public.log_user_access(
  p_page_path text,
  p_session_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    return;
  end if;

  insert into public.user_access_logs (user_id, page_path, session_id)
  values (
    uid,
    left(coalesce(nullif(trim(p_page_path), ''), '/'), 120),
    left(nullif(trim(coalesce(p_session_id, '')), ''), 64)
  );
end;
$$;

revoke all on function public.log_user_access(text, text) from public;
grant execute on function public.log_user_access(text, text) to authenticated;

create or replace function public.admin_list_access_logs(p_limit integer default 200)
returns table (
  id bigint,
  user_id uuid,
  email text,
  display_name text,
  username text,
  avatar_url text,
  page_path text,
  session_id text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  return query
  select
    l.id,
    l.user_id,
    u.email::text,
    coalesce(
      nullif(trim(p.display_name), ''),
      u.raw_user_meta_data ->> 'full_name',
      u.raw_user_meta_data ->> 'name',
      u.email::text
    )::text as display_name,
    p.username::text,
    p.avatar_url::text,
    l.page_path::text,
    l.session_id::text,
    l.created_at
  from public.user_access_logs as l
  join auth.users as u
    on u.id = l.user_id
  left join public.user_profiles as p
    on p.id = l.user_id
  order by l.created_at desc
  limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

revoke all on function public.admin_list_access_logs(integer) from public;
grant execute on function public.admin_list_access_logs(integer) to authenticated;

-- 7. Admin User List (including app_role) & Promote/Demote by Gmail
drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (
  id uuid,
  email text,
  display_name text,
  username text,
  avatar_url text,
  is_active boolean,
  app_role text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  return query
  select
    users.id,
    users.email::text,
    coalesce(
      nullif(trim(profiles.display_name), ''),
      users.raw_user_meta_data ->> 'full_name',
      users.raw_user_meta_data ->> 'name',
      users.email::text
    )::text,
    profiles.username::text,
    profiles.avatar_url::text,
    coalesce(profiles.is_active, true),
    coalesce(users.raw_app_meta_data ->> 'role', 'user')::text as app_role,
    users.created_at,
    coalesce(profiles.updated_at, users.created_at)
  from auth.users as users
  left join public.user_profiles as profiles
    on profiles.id = users.id
  order by users.created_at desc;
end;
$$;

revoke all on function public.admin_list_users() from public;
grant execute on function public.admin_list_users() to authenticated;

create or replace function public.admin_set_user_role(
  p_email text,
  p_role text default 'admin'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  clean_email text := lower(trim(coalesce(p_email, '')));
  clean_role text := lower(trim(coalesce(p_role, 'user')));
  target_user record;
  next_meta jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  if clean_email = '' then
    raise exception 'Enter a valid email address.';
  end if;

  if clean_role not in ('admin', 'laundry_staff', 'user') then
    raise exception 'Role must be admin, laundry_staff, or user.';
  end if;

  select id, email, raw_app_meta_data
  into target_user
  from auth.users
  where lower(email) = clean_email
  limit 1;

  if target_user.id is null then
    raise exception 'No account found with email %. Ask them to sign in with Google once first.', clean_email;
  end if;

  if target_user.id = caller_id and clean_role <> 'admin' then
    raise exception 'You cannot remove your own admin role while signed in.';
  end if;

  if clean_role = 'user' then
    next_meta := coalesce(target_user.raw_app_meta_data, '{}'::jsonb) - 'role';
  else
    next_meta := jsonb_set(coalesce(target_user.raw_app_meta_data, '{}'::jsonb), '{role}', to_jsonb(clean_role));
  end if;

  update auth.users
  set raw_app_meta_data = next_meta,
      updated_at = now()
  where id = target_user.id;

  return jsonb_build_object(
    'id', target_user.id,
    'email', target_user.email,
    'role', clean_role
  );
end;
$$;

revoke all on function public.admin_set_user_role(text, text) from public;
grant execute on function public.admin_set_user_role(text, text) to authenticated;

notify pgrst, 'reload schema';
