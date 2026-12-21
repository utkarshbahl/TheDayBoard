-- Admin edit-user RPC. Already live; captured from the database during the
-- 2026-12-21 audit so the repo can rebuild it. Idempotent.
CREATE OR REPLACE FUNCTION public.admin_update_user_profile(p_user_id uuid, p_display_name text DEFAULT NULL::text, p_username text DEFAULT NULL::text, p_clear_avatar boolean DEFAULT false, p_is_active boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
