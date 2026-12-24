-- Profile status (v371).
-- A short optional status (preset emoji + up to 80 characters) on the
-- one user profile. Own-row RLS on user_profiles already lets each
-- person read/write only their own row, so other people read statuses
-- through the profile_statuses RPC below (signed-in only, and empty
-- while the Admin toggle is off). The emoji preset list mirrors
-- PROFILE_STATUS.emojis in scripts/config.js; change both together.

insert into public.site_settings (key, value) values
  ('profile_status_enabled', 'true')
on conflict (key) do nothing;

alter table public.user_profiles
  add column if not exists status_emoji text,
  add column if not exists status_text text,
  add column if not exists status_updated_at timestamptz;

alter table public.user_profiles
  drop constraint if exists user_profiles_status_emoji_check;
alter table public.user_profiles
  add constraint user_profiles_status_emoji_check
  check (status_emoji is null or status_emoji in
    ('📚', '🎧', '🎮', '⚽', '☕', '🌙', '🔥', '✨'));

alter table public.user_profiles
  drop constraint if exists user_profiles_status_text_check;
alter table public.user_profiles
  add constraint user_profiles_status_text_check
  check (status_text is null or (
    char_length(trim(status_text)) between 1 and 80
    and status_text !~ '[\r\n]'
  ));

-- Normalise on write, stamp status_updated_at on every status change,
-- and block setting a new status while the Admin toggle is off
-- (clearing a status stays allowed; existing statuses stay stored).
create or replace function public.guard_profile_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed boolean;
begin
  new.status_emoji := nullif(trim(coalesce(new.status_emoji, '')), '');
  new.status_text := nullif(
    trim(regexp_replace(coalesce(new.status_text, ''), '\s+', ' ', 'g')), '');
  if tg_op = 'INSERT' then
    v_changed := new.status_emoji is not null or new.status_text is not null;
  else
    v_changed := new.status_emoji is distinct from old.status_emoji
      or new.status_text is distinct from old.status_text;
  end if;
  if v_changed then
    if (new.status_emoji is not null or new.status_text is not null)
       and current_user = 'authenticated'
       and exists (select 1 from public.site_settings
                   where key = 'profile_status_enabled' and value = 'false') then
      raise exception 'Profile status is currently turned off';
    end if;
    new.status_updated_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_status()
  from public, anon, authenticated;

drop trigger if exists user_profiles_status_guard on public.user_profiles;
create trigger user_profiles_status_guard
  before insert or update on public.user_profiles
  for each row execute function public.guard_profile_status();

-- Lifetime total of statuses set: bumped on every new/changed
-- non-empty status, never decremented when a status is cleared or an
-- account is deleted.
create or replace function public.record_profile_status_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.status_emoji is not null or new.status_text is not null)
     and (tg_op = 'INSERT'
          or new.status_emoji is distinct from old.status_emoji
          or new.status_text is distinct from old.status_text) then
    perform public.bump_lifetime_stat('profile_statuses_set');
  end if;
  return new;
end;
$$;
revoke all on function public.record_profile_status_event()
  from public, anon, authenticated;

drop trigger if exists user_profiles_status_event on public.user_profiles;
create trigger user_profiles_status_event
  after insert or update on public.user_profiles
  for each row execute function public.record_profile_status_event();

-- Statuses for people the caller already knows (conversation peers,
-- a searched @username). Signed-in only; returns nothing while the
-- Admin toggle is off, so turning it off hides every status display.
create or replace function public.profile_statuses(p_user_ids uuid[])
returns table (id uuid, status_emoji text, status_text text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'profile_status_enabled' and value = 'false') then
    return;
  end if;
  return query
  select p.id, p.status_emoji, p.status_text
  from public.user_profiles p
  where p.id = any(coalesce(p_user_ids, array[]::uuid[]))
    and (p.status_emoji is not null or p.status_text is not null);
end;
$$;
revoke all on function public.profile_statuses(uuid[]) from public, anon;
grant execute on function public.profile_statuses(uuid[]) to authenticated;

-- Admin stats: lifetime total never drops when statuses are cleared.
create or replace function public.admin_profile_status_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'statusUsersNow', (select count(*) from public.user_profiles
      where status_emoji is not null or status_text is not null),
    'statusSetToday', (select count(*) from public.user_profiles
      where (status_emoji is not null or status_text is not null)
        and (status_updated_at at time zone 'Asia/Kolkata')::date = ist_today),
    'statusTotal', public.lifetime_stat('profile_statuses_set')
  );
end;
$$;
revoke all on function public.admin_profile_status_stats() from public, anon;
grant execute on function public.admin_profile_status_stats() to authenticated;

notify pgrst, 'reload schema';
