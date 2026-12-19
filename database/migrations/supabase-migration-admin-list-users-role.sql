-- Recreate admin_list_users() with app_role from raw_app_meta_data.
-- Fixes ADMIN badge missing when live DB has an older function version.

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
