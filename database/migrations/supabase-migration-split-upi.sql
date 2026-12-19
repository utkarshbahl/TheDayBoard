-- Split & Spend: Connect UPI.
-- Stores each user's UPI ID on their profile so linked friends get
-- one-tap pay links / QR when settling. The app works without this
-- migration (UPI ID is kept locally + in the synced split data);
-- running it makes the ID visible to linked @username friends.
alter table public.user_profiles
  add column if not exists upi_id text
  check (upi_id is null or upi_id ~ '^[a-zA-Z0-9._-]{2,}@[a-zA-Z][a-zA-Z0-9]{1,}$');

-- Exact @username lookup now also returns upi_id. Study fields are
-- returned as null (study_sessions was dropped); signature kept so
-- existing callers do not break.
drop function if exists public.lookup_profile_by_username(text);
create function public.lookup_profile_by_username(p_username text)
returns table (
  id uuid,
  display_name text,
  username text,
  avatar_url text,
  total_minutes_today integer,
  total_minutes_all integer,
  is_studying boolean,
  upi_id text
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
    coalesce(nullif(trim(p.display_name), ''), p.username)::text,
    p.username::text,
    p.avatar_url::text,
    null::integer,
    null::integer,
    null::boolean,
    p.upi_id::text
  from public.user_profiles as p
  where lower(p.username) = normalized
    and p.is_active = true
    and p.is_discoverable = true
  limit 1;
end;
$$;

revoke all on function public.lookup_profile_by_username(text) from public;
grant execute on function public.lookup_profile_by_username(text) to authenticated;
