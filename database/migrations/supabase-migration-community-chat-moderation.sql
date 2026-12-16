-- Run in the Supabase SQL Editor after supabase-migration-community-chat.sql.
-- Adds trusted admin badges, instant per-message deletion support, and timed posting restrictions.

alter table public.community_chat_messages
  add column if not exists author_is_admin boolean not null default false;

update public.community_chat_messages as messages
set author_is_admin = exists (
  select 1
  from auth.users as users
  where users.id = messages.author_id
    and users.raw_app_meta_data ->> 'role' = 'admin'
);

create table if not exists public.community_chat_restrictions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  restricted_until timestamptz not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.community_chat_restrictions enable row level security;
revoke all on public.community_chat_restrictions from anon, authenticated;

create or replace function public.admin_restrict_community_chat_user(
  p_user_id uuid,
  p_duration_minutes integer
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  restriction_expiry timestamptz;
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;

  if p_duration_minutes is null or p_duration_minutes not in (15, 60, 1440, 10080) then
    raise exception 'Choose a restriction duration between 15 minutes and 7 days.';
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'User not found.';
  end if;

  if exists (
    select 1
    from auth.users
    where id = p_user_id
      and raw_app_meta_data ->> 'role' = 'admin'
  ) then
    raise exception 'Administrators cannot be restricted from the community chat.';
  end if;

  restriction_expiry := now() + make_interval(mins => p_duration_minutes);
  insert into public.community_chat_restrictions (user_id, restricted_until, created_by)
  values (p_user_id, restriction_expiry, auth.uid())
  on conflict (user_id) do update
  set restricted_until = excluded.restricted_until,
      created_by = excluded.created_by,
      created_at = now();

  return restriction_expiry;
end;
$$;

revoke all on function public.admin_restrict_community_chat_user(uuid, integer) from public;
grant execute on function public.admin_restrict_community_chat_user(uuid, integer) to authenticated;

create or replace function public.prepare_community_chat_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_name text;
  restriction_expiry timestamptz;
begin
  if new.author_id <> auth.uid() then
    raise exception 'You can only post as yourself.';
  end if;

  if not exists (
    select 1 from public.user_profiles as profiles
    where profiles.id = auth.uid() and coalesce(profiles.is_active, true) = true
  ) then
    raise exception 'An active student profile is required to post.';
  end if;

  new.author_is_admin := exists (
    select 1
    from auth.users as users
    where users.id = auth.uid()
      and users.raw_app_meta_data ->> 'role' = 'admin'
  );

  if not new.author_is_admin then
    select restrictions.restricted_until
    into restriction_expiry
    from public.community_chat_restrictions as restrictions
    where restrictions.user_id = auth.uid()
      and restrictions.restricted_until > now();

    if restriction_expiry is not null then
      raise exception 'Your chat posting restriction is active until %',
        floor(extract(epoch from restriction_expiry))::bigint;
    end if;
  end if;

  if not exists (
    select 1 from public.site_settings as settings
    where settings.key = 'community_chat_enabled' and settings.value = 'true'
  ) then
    raise exception 'Community chat posting is paused.';
  end if;

  if not exists (
    select 1 from public.site_section_visibility as visibility
    where visibility.section_key = 'community-chat' and visibility.is_public = true
  ) then
    raise exception 'Community chat is unavailable.';
  end if;

  select coalesce(
    nullif(trim(profiles.display_name), ''),
    nullif(trim(profiles.username), ''),
    'Student'
  )
  into profile_name
  from public.user_profiles as profiles
  where profiles.id = auth.uid();

  new.author_name := profile_name;
  new.message := trim(new.message);
  new.created_at := now();
  new.expires_at := now() + interval '4 hours';
  delete from public.community_chat_messages where expires_at <= now();
  return new;
end;
$$;

notify pgrst, 'reload schema';
