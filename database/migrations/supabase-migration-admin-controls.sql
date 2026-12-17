-- Run this in Supabase SQL Editor after supabase-migration-user-profiles.sql.
-- Adds full admin management capabilities across user profiles, site settings, and laundry status.

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'user_profiles'
      and column_name = 'full_name'
  ) then
    execute 'alter table public.user_profiles alter column full_name drop not null';
    execute 'update public.user_profiles set display_name = full_name where (display_name is null or trim(display_name) = '''') and full_name is not null and trim(full_name) <> ''''';
  end if;
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'user_profiles'
      and column_name = 'name'
  ) then
    execute 'alter table public.user_profiles alter column name drop not null';
  end if;
end
$$;

-- 1. Allow admins to insert new site_settings keys (not just update existing ones).
grant insert, update on public.site_settings to authenticated;

drop policy if exists "Admins can insert site settings" on public.site_settings;
create policy "Admins can insert site settings"
  on public.site_settings for insert to authenticated
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

insert into public.site_settings (key, value) values
  ('profile_setup_required', 'true'),
  ('profile_avatar_uploads_enabled', 'true'),
  ('default_theme', 'light'),
  ('laundry_notice', ''),
  ('bus_notice', ''),
  ('placements_notice', ''),
  ('eateries_notice', '')
on conflict (key) do nothing;

-- 2. Allow admins (in addition to laundry_staff) to update laundry_status.
drop policy if exists "Laundry staff can update the laundry status" on public.laundry_status;
create policy "Laundry staff can update the laundry status"
on public.laundry_status for update to authenticated
using ((select auth.jwt() -> 'app_metadata' ->> 'role') in ('laundry_staff', 'admin'))
with check ((select auth.jwt() -> 'app_metadata' ->> 'role') in ('laundry_staff', 'admin'));

-- 3. Expand admin_list_users() to include active state and last profile update.
drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (
  id uuid,
  email text,
  display_name text,
  username text,
  avatar_url text,
  is_active boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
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

-- 4. Admin RPC to moderate/update any user's profile (display name, username, avatar reset, active status).
create or replace function public.admin_update_user_profile(
  p_user_id uuid,
  p_display_name text default null,
  p_username text default null,
  p_clear_avatar boolean default false,
  p_is_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_email text;
  clean_name text;
  clean_username text;
  reserved constant text[] := array[
    'admin', 'administrator', 'staff', 'support', 'help',
    'thedayboard', 'dayboard', 'signin', 'signup', 'login',
    'logout', 'profile', 'settings', 'system', 'root',
    'null', 'undefined', 'api', 'ethers', 'ethersclub'
  ];
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;

  select users.email::text into target_email
  from auth.users as users
  where users.id = p_user_id;

  if target_email is null then
    raise exception 'User not found';
  end if;

  clean_name := nullif(regexp_replace(trim(coalesce(p_display_name, '')), '\s+', ' ', 'g'), '');
  clean_username := nullif(lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', '')), '');

  if clean_username is not null then
    if char_length(clean_username) < 3 or char_length(clean_username) > 24 then
      raise exception 'Username must be 3 to 24 characters.';
    end if;
    if clean_username !~ '^[a-z0-9][a-z0-9._-]*[a-z0-9]$' or clean_username ~ '[._-]{2}' then
      raise exception 'Use lowercase letters, numbers, and single dots, underscores, or hyphens.';
    end if;
    if clean_username = any(reserved) then
      raise exception 'This username is reserved.';
    end if;
    if exists (
      select 1
      from public.user_profiles as profiles
      where lower(profiles.username) = clean_username
        and profiles.id <> p_user_id
    ) then
      raise exception 'This username is already taken.';
    end if;
  end if;

  insert into public.user_profiles (id, email, display_name, username, avatar_url, is_active)
  values (
    p_user_id,
    target_email,
    clean_name,
    clean_username,
    null,
    coalesce(p_is_active, true)
  )
  on conflict (id) do update set
    display_name = excluded.display_name,
    username = excluded.username,
    avatar_url = case when p_clear_avatar then null else public.user_profiles.avatar_url end,
    is_active = coalesce(p_is_active, public.user_profiles.is_active),
    updated_at = now();

  return jsonb_build_object(
    'id', p_user_id,
    'display_name', clean_name,
    'username', clean_username,
    'is_active', coalesce(p_is_active, true)
  );
end;
$$;

revoke all on function public.admin_update_user_profile(uuid, text, text, boolean, boolean) from public;
grant execute on function public.admin_update_user_profile(uuid, text, text, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';
