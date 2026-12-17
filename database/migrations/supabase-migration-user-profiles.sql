-- Run this in Supabase SQL Editor after supabase-migration-google-auth.sql.
-- Enables self-service profile personalization: profile photo (Storage bucket + URL),
-- display name, and unique case-insensitive @username with live availability checks.

create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  username text,
  avatar_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles
  add column if not exists email text,
  add column if not exists display_name text,
  add column if not exists username text,
  add column if not exists avatar_url text,
  add column if not exists is_active boolean not null default true,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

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

update public.user_profiles
set username = null
where username is not null and trim(username) = '';

alter table public.user_profiles
  drop constraint if exists user_profiles_username_format_check;

alter table public.user_profiles
  add constraint user_profiles_username_format_check
  check (
    username is null
    or (
      char_length(username) between 3 and 24
      and username ~ '^[a-z0-9][a-z0-9._-]*[a-z0-9]$'
      and username !~ '[._-]{2}'
    )
  );

create unique index if not exists user_profiles_username_lower_idx
  on public.user_profiles (lower(username))
  where username is not null;

create or replace function public.set_user_profiles_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    if tg_op = 'INSERT' then
      new.is_active = true;
    elsif tg_op = 'UPDATE' then
      new.is_active = old.is_active;
      new.created_at = old.created_at;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists user_profiles_updated_at on public.user_profiles;
create trigger user_profiles_updated_at
before insert or update on public.user_profiles
for each row execute function public.set_user_profiles_updated_at();

alter table public.user_profiles enable row level security;

drop policy if exists "Users can view their own profile" on public.user_profiles;
create policy "Users can view their own profile"
on public.user_profiles for select to authenticated
using ((select auth.uid()) = id);

drop policy if exists "Users can insert their own profile" on public.user_profiles;
create policy "Users can insert their own profile"
on public.user_profiles for insert to authenticated
with check ((select auth.uid()) = id);

drop policy if exists "Users can update their own profile" on public.user_profiles;
create policy "Users can update their own profile"
on public.user_profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

grant select, insert, update on public.user_profiles to authenticated;

create or replace function public.check_username_available(candidate text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text;
  reserved constant text[] := array[
    'admin', 'administrator', 'staff', 'support', 'help',
    'thedayboard', 'dayboard', 'signin', 'signup', 'login',
    'logout', 'profile', 'settings', 'system', 'root',
    'null', 'undefined', 'api', 'ethers', 'ethersclub'
  ];
  is_taken boolean;
begin
  normalized := lower(regexp_replace(trim(coalesce(candidate, '')), '^@+', ''));

  if char_length(normalized) < 3 or char_length(normalized) > 24 then
    return jsonb_build_object(
      'available', false,
      'username', normalized,
      'reason', 'Username must be 3 to 24 characters.'
    );
  end if;

  if normalized !~ '^[a-z0-9][a-z0-9._-]*[a-z0-9]$' or normalized ~ '[._-]{2}' then
    return jsonb_build_object(
      'available', false,
      'username', normalized,
      'reason', 'Use lowercase letters, numbers, and single dots, underscores, or hyphens.'
    );
  end if;

  if normalized = any(reserved) then
    return jsonb_build_object(
      'available', false,
      'username', normalized,
      'reason', 'This username is reserved.'
    );
  end if;

  select exists(
    select 1
    from public.user_profiles as profiles
    where lower(profiles.username) = normalized
      and profiles.id <> coalesce((select auth.uid()), '00000000-0000-0000-0000-000000000000'::uuid)
  ) into is_taken;

  if is_taken then
    return jsonb_build_object(
      'available', false,
      'username', normalized,
      'reason', 'This username is already taken.'
    );
  end if;

  return jsonb_build_object(
    'available', true,
    'username', normalized,
    'reason', 'Available'
  );
end;
$$;

revoke all on function public.check_username_available(text) from public;
grant execute on function public.check_username_available(text) to authenticated, anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view profile avatars" on storage.objects;
create policy "Public can view profile avatars"
on storage.objects for select
using (bucket_id = 'avatars');

drop policy if exists "Users can upload their own avatar" on storage.objects;
create policy "Users can upload their own avatar"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Users can update their own avatar" on storage.objects;
create policy "Users can update their own avatar"
on storage.objects for update to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Users can delete their own avatar" on storage.objects;
create policy "Users can delete their own avatar"
on storage.objects for delete to authenticated
using (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (
  id uuid,
  email text,
  display_name text,
  username text,
  avatar_url text,
  created_at timestamptz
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
    users.created_at
  from auth.users as users
  left join public.user_profiles as profiles
    on profiles.id = users.id
  order by users.created_at desc;
end;
$$;

revoke all on function public.admin_list_users() from public;
grant execute on function public.admin_list_users() to authenticated;

notify pgrst, 'reload schema';
