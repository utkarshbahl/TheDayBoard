-- Auto-assign a unique @username to every user who does not have one,
-- derived from the same recommendations shown in Profile
-- (name-based first, then email-based), until they change it in
-- Profile. Backfills existing users (including auth users with no
-- profile row yet), covers new sign-ups via trigger, and exposes
-- ensure_my_username() for the client to call on sign-in.

create or replace function public.username_slug(raw text)
returns text
language sql
immutable
set search_path = ''
as $$
  select trim(both '._-' from regexp_replace(
    regexp_replace(lower(coalesce(raw, '')), '[^a-z0-9._-]+', '', 'g'),
    '[._-]{2,}', '.', 'g'));
$$;

create or replace function public.username_candidates(p_name text, p_email text)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  words text[];
  email_local text;
  candidates text[] := array[]::text[];
begin
  select array_agg(word) into words
  from (
    select regexp_replace(word, '[^a-z0-9]', '', 'g') as word
    from regexp_split_to_table(lower(coalesce(p_name, '')), '\s+') as word
  ) cleaned
  where word <> '';

  if coalesce(array_length(words, 1), 0) >= 2 then
    candidates := candidates || array[
      left(words[1], 12) || '.' || left(words[2], 11),
      left(words[1], 20) || '_' || left(words[2], 1),
      left(words[1], 20) || left(words[2], 2),
      left(words[1] || words[2], 24),
      left(words[1], 11) || '_' || left(words[2], 12),
      left(words[1], 11) || '.' || left(words[2], 1)
    ];
  elsif coalesce(array_length(words, 1), 0) = 1 then
    candidates := candidates || array[
      left(words[1], 24),
      left(words[1], 21) || '_26',
      left(words[1], 17) || '.campus'
    ];
  end if;

  email_local := public.username_slug(split_part(coalesce(p_email, ''), '@', 1));
  if email_local <> '' then
    candidates := candidates || array[
      left(email_local, 24),
      left(email_local, 21) || '_db'
    ];
  end if;

  return candidates;
end;
$$;

create or replace function public.generate_available_username(
  p_name text,
  p_email text,
  p_exclude_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  reserved constant text[] := array[
    'admin', 'administrator', 'staff', 'support', 'help',
    'thedayboard', 'dayboard', 'signin', 'signup', 'login',
    'logout', 'profile', 'settings', 'system', 'root',
    'null', 'undefined', 'api', 'ethers', 'ethersclub'
  ];
  candidate text;
  base text;
  suffix integer;
begin
  -- Serialize assignment so two users never race for the same handle.
  perform pg_advisory_xact_lock(hashtext('dayboard-username-assign'));

  foreach candidate in array public.username_candidates(p_name, p_email)
  loop
    candidate := public.username_slug(candidate);
    if char_length(candidate) between 3 and 24
       and candidate ~ '^[a-z0-9][a-z0-9._-]*[a-z0-9]$'
       and candidate !~ '[._-]{2}'
       and candidate <> all(reserved)
       and not exists (
         select 1 from public.user_profiles
         where lower(username) = candidate
           and (p_exclude_id is null or id <> p_exclude_id)
       ) then
      return candidate;
    end if;
  end loop;

  base := coalesce(
    nullif(public.username_slug((public.username_candidates(p_name, p_email))[1]), ''),
    'student'
  );
  base := left(base, 18);
  if char_length(base) < 3 then
    base := 'student';
  end if;

  for suffix in 1..9999 loop
    candidate := base || '_' || suffix::text;
    if candidate <> all(reserved)
       and not exists (
         select 1 from public.user_profiles
         where lower(username) = candidate
           and (p_exclude_id is null or id <> p_exclude_id)
       ) then
      return candidate;
    end if;
  end loop;

  return 'student_' || left(replace(gen_random_uuid()::text, '-', ''), 10);
end;
$$;

revoke all on function public.generate_available_username(text, text, uuid) from public;

-- Any profile saved without a username gets one assigned.
create or replace function public.assign_username_if_missing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.username is null or trim(new.username) = '' then
    new.username := public.generate_available_username(
      new.display_name, new.email, new.id);
  else
    new.username := lower(trim(new.username));
  end if;
  return new;
end;
$$;

drop trigger if exists user_profiles_assign_username on public.user_profiles;
create trigger user_profiles_assign_username
before insert or update on public.user_profiles
for each row execute function public.assign_username_if_missing();

-- New sign-ups get a profile with an auto-assigned username at once.
-- Failure here must never block sign-up; ensure_my_username() retries.
create or replace function public.create_profile_on_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), '')
    ),
    coalesce(
      new.raw_user_meta_data ->> 'avatar_url',
      new.raw_user_meta_data ->> 'picture'
    )
  )
  on conflict (id) do nothing;
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
after insert on auth.users
for each row execute function public.create_profile_on_signup();

-- Client entry point: guarantee the signed-in user has a profile and
-- a username, and return the profile.
create or replace function public.ensure_my_username()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  profile public.user_profiles%rowtype;
begin
  if me is null then
    raise exception 'Sign in required';
  end if;

  insert into public.user_profiles (id, email, display_name, avatar_url)
  select
    users.id,
    users.email,
    coalesce(
      nullif(trim(users.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(users.raw_user_meta_data ->> 'name'), '')
    ),
    coalesce(
      users.raw_user_meta_data ->> 'avatar_url',
      users.raw_user_meta_data ->> 'picture'
    )
  from auth.users as users
  where users.id = me
  on conflict (id) do nothing;

  -- Fires the assign trigger if the username is still missing.
  update public.user_profiles
  set username = username
  where id = me and (username is null or trim(username) = '');

  select * into profile from public.user_profiles where id = me;
  return jsonb_build_object(
    'id', profile.id,
    'email', profile.email,
    'display_name', profile.display_name,
    'username', profile.username,
    'avatar_url', profile.avatar_url,
    'updated_at', profile.updated_at
  );
end;
$$;

revoke all on function public.ensure_my_username() from public;
grant execute on function public.ensure_my_username() to authenticated;

-- Backfill: profiles for auth users who never created one (trigger
-- assigns the username), then usernames for profiles missing one.
insert into public.user_profiles (id, email, display_name, avatar_url)
select
  users.id,
  users.email,
  coalesce(
    nullif(trim(users.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(users.raw_user_meta_data ->> 'name'), '')
  ),
  coalesce(
    users.raw_user_meta_data ->> 'avatar_url',
    users.raw_user_meta_data ->> 'picture'
  )
from auth.users as users
left join public.user_profiles as profiles on profiles.id = users.id
where profiles.id is null
on conflict (id) do nothing;

update public.user_profiles
set username = null
where username is null or trim(username) = '';

notify pgrst, 'reload schema';

-- Stored identity snapshots (Jam host/members/chat/queue, Games
-- presence, Bus riders) now hold the @username; rewrite old rows
-- that still hold a display name.
update public.listening_rooms r
set host_name = '@' || p.username
from public.user_profiles p
where p.id = r.host_id and p.username is not null
  and r.host_name not like '@%';

update public.listening_members m
set display_name = '@' || p.username
from public.user_profiles p
where p.id = m.user_id and p.username is not null
  and m.display_name not like '@%';

update public.listening_messages m
set sender_name = '@' || p.username
from public.user_profiles p
where p.id = m.sender_id and p.username is not null
  and m.sender_name not like '@%';

update public.listening_queue q
set added_by_name = '@' || p.username
from public.user_profiles p
where p.id = q.added_by and p.username is not null
  and q.added_by_name not like '@%';

update public.game_presence g
set display_name = '@' || p.username
from public.user_profiles p
where p.id = g.user_id and p.username is not null
  and g.display_name not like '@%';

update public.bus_live_shares b
set display_name = '@' || p.username
from public.user_profiles p
where p.id = b.user_id and p.username is not null
  and b.display_name not like '@%';

-- Admin message list shows the sender's @username.
create or replace function public.admin_list_direct_messages()
returns table (id bigint, conversation_id uuid, sender_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query select m.id, m.conversation_id,
    coalesce('@' || p.username, '@unknown')::text,
    m.body, m.created_at
  from public.direct_messages m
  left join public.user_profiles p on p.id = m.sender_id
  order by m.created_at desc limit 200;
end;
$$;
revoke all on function public.admin_list_direct_messages() from public;
grant execute on function public.admin_list_direct_messages() to authenticated;

notify pgrst, 'reload schema';
