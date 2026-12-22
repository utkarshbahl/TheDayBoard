-- Official TheDayBoard account + one-time welcome message.
-- Every current and future user gets exactly one welcome DM from
-- @thedayboard (logo avatar). Replies land in Admin -> Private
-- Messages, where any admin can read and reply as TheDayBoard.
-- The official account cannot be called (buttons hidden + DB block).
insert into public.site_settings (key, value) values
  ('private_message_welcome_enabled', 'true'),
  ('private_message_welcome_text', 'Welcome to TheDayBoard! Everything on campus, right now — Jam rooms, games, messages, laundry, mess and bus in one place. Check the About section to see what each part does, and reply here if you need help.')
on conflict (key) do nothing;

-- Official auth user: no password, no identity, banned forever, so it
-- can never be signed into. Fixed id keeps the migration idempotent.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, is_super_admin, created_at, updated_at,
  banned_until, is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  '00000000-0000-4000-8000-000000000001',
  'authenticated', 'authenticated', 'thedayboard@thedayboard.me', null, now(),
  '{"provider":"system","providers":["system"],"role":"official"}'::jsonb,
  '{"full_name":"TheDayBoard"}'::jsonb,
  false, now(), now(), 'infinity'::timestamptz, false, false
)
on conflict (id) do nothing;

insert into public.user_profiles (id, email, display_name, username, avatar_url, is_active, is_discoverable)
values (
  '00000000-0000-4000-8000-000000000001',
  'thedayboard@thedayboard.me',
  'TheDayBoard',
  'thedayboard',
  'https://www.thedayboard.me/assets/thedayboard-logo-square.svg',
  true,
  false
)
on conflict (id) do update
  set email = excluded.email,
      display_name = excluded.display_name,
      username = excluded.username,
      avatar_url = excluded.avatar_url,
      is_active = true,
      is_discoverable = false;

alter table public.direct_messages
  add column if not exists is_welcome boolean not null default false;

create table if not exists public.welcome_messages (
  user_id uuid primary key references auth.users (id) on delete cascade,
  conversation_id uuid not null references public.direct_conversations (id) on delete cascade,
  message_id bigint not null unique references public.direct_messages (id) on delete cascade,
  sent_at timestamptz not null default now()
);
alter table public.welcome_messages enable row level security;
revoke all on table public.welcome_messages from public, anon, authenticated;

create table if not exists public.official_inbox_state (
  conversation_id uuid primary key references public.direct_conversations (id) on delete cascade,
  last_read_at timestamptz not null default '-infinity'::timestamptz
);
alter table public.official_inbox_state enable row level security;
revoke all on table public.official_inbox_state from public, anon, authenticated;

create or replace function public.official_user_id()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select id from public.user_profiles where username = 'thedayboard' limit 1
$$;
revoke all on function public.official_user_id() from public, anon, authenticated;

-- Message insert guard: official sends (welcome + Admin replies) are
-- system/admin actions, not a signed-in user sending as themselves.
-- Nobody else can mark a message as the welcome message.
create or replace function public.prepare_direct_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  official uuid := public.official_user_id();
begin
  if new.sender_id = official then
    if auth.uid() is not null
       and coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin'
       and not new.is_welcome then
      raise exception 'Only an admin can send as TheDayBoard.';
    end if;
    new.body := left(trim(new.body), 2000);
    new.created_at := now();
    return new;
  end if;
  new.is_welcome := false;
  if new.sender_id <> auth.uid() then raise exception 'You can only send messages as yourself.'; end if;
  if not exists (select 1 from public.user_profiles p where p.id = auth.uid() and p.is_active = true) then raise exception 'An active profile is required to send messages.'; end if;
  if (select count(*) from public.direct_messages m where m.sender_id = auth.uid() and m.created_at > now() - interval '1 minute') >= 30 then raise exception 'Please wait before sending more messages.'; end if;
  new.body := left(trim(new.body), 2000);
  new.created_at := now();
  return new;
end;
$$;

create or replace function public.validate_direct_message_enhancements()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.sender_id = public.official_user_id() then
    return new;
  end if;
  if not exists (
    select 1 from public.user_profiles p
    where p.id=auth.uid() and p.is_active=true and nullif(trim(p.username), '') is not null
  ) then
    raise exception 'Create your profile and choose an @username before sending messages.';
  end if;
  if new.reply_to_id is not null and exists (select 1 from public.site_settings where key='private_message_replies_enabled' and value='false') then
    raise exception 'Message replies are currently disabled.';
  end if;
  if new.reply_to_id is not null and not exists (
    select 1 from public.direct_messages parent where parent.id=new.reply_to_id and parent.conversation_id=new.conversation_id
  ) then raise exception 'Reply target must belong to this conversation.'; end if;
  if new.attachment_path is not null and exists (select 1 from public.site_settings where key='private_message_attachments_enabled' and value='false') then
    raise exception 'Message attachments are currently disabled.';
  end if;
  if new.attachment_path is not null then
    if new.attachment_path !~ ('^' || new.conversation_id::text || '/' || auth.uid()::text || '/[^/]+$')
       or new.attachment_name is null or new.attachment_type is null or new.attachment_size is null then
      raise exception 'Attachment metadata is invalid.';
    end if;
  elsif new.attachment_name is not null or new.attachment_type is not null or new.attachment_size is not null then
    raise exception 'Attachment metadata is incomplete.';
  end if;
  return new;
end;
$$;

-- Calls to/from the official account are blocked in the DB as well as
-- hidden in the UI.
create or replace function public.prepare_direct_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if new.caller_id is distinct from auth.uid() then
    raise exception 'You can only start calls as yourself.';
  end if;
  if new.caller_id = official or new.callee_id = official then
    raise exception 'TheDayBoard account cannot take calls.';
  end if;
  if exists (select 1 from public.site_settings where key = 'private_messages_enabled' and value = 'false')
     or exists (select 1 from public.site_settings where key = 'private_message_calls_enabled' and value = 'false') then
    raise exception 'Calls are currently unavailable.';
  end if;
  if not exists (
    select 1 from public.direct_conversations c
    where c.id = new.conversation_id
      and ((c.user_one = new.caller_id and c.user_two = new.callee_id)
        or (c.user_one = new.callee_id and c.user_two = new.caller_id))
  ) then
    raise exception 'Calls need an existing conversation with that person.';
  end if;
  update public.direct_calls
     set status = 'missed', ended_at = now()
   where status = 'ringing'
     and created_at < now() - interval '2 minutes'
     and (caller_id in (new.caller_id, new.callee_id)
       or callee_id in (new.caller_id, new.callee_id));
  if exists (
    select 1 from public.direct_calls
    where status in ('ringing', 'accepted')
      and (caller_id in (new.caller_id, new.callee_id)
        or callee_id in (new.caller_id, new.callee_id))
  ) then
    raise exception 'One of you is already in a call.';
  end if;
  new.status := 'ringing';
  new.answer := null;
  new.answered_at := null;
  new.ended_at := null;
  new.created_at := now();
  return new;
end;
$$;

-- Send the welcome DM once. Callable for yourself, by an admin for
-- anyone, or by the system (trigger/backfill, auth.uid() is null).
create or replace function public.ensure_welcome_message(p_user_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
  target uuid := coalesce(p_user_id, auth.uid());
  welcome_text text;
  conversation uuid;
  message bigint;
begin
  if official is null or target is null or target = official then
    return false;
  end if;
  if auth.uid() is not null
     and auth.uid() is distinct from target
     and coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'You can only ensure your own welcome message.';
  end if;
  if exists (select 1 from public.site_settings where key = 'private_message_welcome_enabled' and value = 'false')
     or exists (select 1 from public.site_settings where key = 'private_messages_enabled' and value = 'false') then
    return false;
  end if;
  if not exists (select 1 from public.user_profiles p where p.id = target and p.is_active = true) then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtext('welcome:' || target::text));
  if exists (select 1 from public.welcome_messages w where w.user_id = target) then
    return false;
  end if;

  select nullif(trim(value), '') into welcome_text
  from public.site_settings where key = 'private_message_welcome_text';
  welcome_text := coalesce(welcome_text,
    'Welcome to TheDayBoard! Everything on campus, right now — Jam rooms, games, messages, laundry, mess and bus in one place. Check the About section to see what each part does, and reply here if you need help.');

  insert into public.direct_conversations (user_one, user_two)
  values (least(official, target), greatest(official, target))
  on conflict (user_one, user_two) do nothing;
  select id into conversation from public.direct_conversations
  where user_one = least(official, target) and user_two = greatest(official, target);

  insert into public.direct_messages (conversation_id, sender_id, body, is_welcome)
  values (conversation, official, welcome_text, true)
  returning id into message;

  insert into public.welcome_messages (user_id, conversation_id, message_id)
  values (target, conversation, message)
  on conflict (user_id) do nothing;
  return true;
end;
$$;
revoke all on function public.ensure_welcome_message(uuid) from public, anon;
grant execute on function public.ensure_welcome_message(uuid) to authenticated;

-- New users: welcome as soon as their profile exists. Failure must
-- never block sign-up; ensure_welcome_message() on sign-in retries.
create or replace function public.send_welcome_on_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.ensure_welcome_message(new.id);
  exception when others then
    null;
  end;
  return new;
end;
$$;
drop trigger if exists user_profiles_send_welcome on public.user_profiles;
create trigger user_profiles_send_welcome
after insert on public.user_profiles
for each row execute function public.send_welcome_on_profile();

-- Welcome messages never expire with normal message retention.
create or replace function public.cleanup_expired_direct_messages()
returns bigint language plpgsql security definer set search_path = '' as $$
declare removed_count bigint; retention_days integer;
begin
  select greatest(1, least(3650, coalesce((case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end),7))) into retention_days
    from public.site_settings where key='private_message_retention_days';
  retention_days := coalesce(retention_days,7);
  delete from public.direct_messages
  where created_at < now() - make_interval(days => retention_days)
    and not is_welcome;
  get diagnostics removed_count = row_count;
  return removed_count;
end;
$$;
revoke all on function public.cleanup_expired_direct_messages() from public, anon, authenticated;

-- Conversation list + unread badge keep the welcome message visible
-- past the retention window.
create or replace function public.list_direct_conversations()
returns table (conversation_id uuid, peer_id uuid, display_name text, username text, avatar_url text, last_message text, last_message_at timestamptz, unread_count bigint)
language sql security definer set search_path = '' as $$
  select c.id, p.id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.username::text, p.avatar_url::text,
    (select m.body from public.direct_messages m where m.conversation_id=c.id
      and (m.is_welcome or m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7)))
      order by m.created_at desc limit 1),
    (select m.created_at from public.direct_messages m where m.conversation_id=c.id
      and (m.is_welcome or m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7)))
      order by m.created_at desc limit 1),
    (select count(*) from public.direct_messages m where m.conversation_id=c.id and m.sender_id<>auth.uid()
      and m.created_at > case when c.user_one=auth.uid() then c.last_read_one_at else c.last_read_two_at end
      and (m.is_welcome or m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7))))
  from public.direct_conversations c
  join public.user_profiles p on p.id=case when c.user_one=auth.uid() then c.user_two else c.user_one end
  where auth.uid() in (c.user_one,c.user_two) and p.is_active=true
  order by coalesce((select max(m.created_at) from public.direct_messages m where m.conversation_id=c.id
    and (m.is_welcome or m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7)))),c.created_at) desc
$$;
revoke all on function public.list_direct_conversations() from public;
grant execute on function public.list_direct_conversations() to authenticated;

create or replace function public.get_unread_direct_message_count()
returns bigint language sql stable security definer set search_path = '' as $$
  select count(distinct c.id)
  from public.direct_messages m
  join public.direct_conversations c on c.id=m.conversation_id
  join public.user_profiles me on me.id=auth.uid() and me.is_active=true
  join public.user_profiles peer on peer.id=case when c.user_one=auth.uid() then c.user_two else c.user_one end and peer.is_active=true
  where auth.uid() in (c.user_one,c.user_two) and m.sender_id<>auth.uid()
    and m.created_at > case when c.user_one=auth.uid() then c.last_read_one_at else c.last_read_two_at end
    and not exists (select 1 from public.direct_conversation_preferences pref where pref.conversation_id=c.id and pref.user_id=auth.uid() and pref.is_muted)
    and (m.is_welcome or m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7)))
$$;
revoke all on function public.get_unread_direct_message_count() from public, anon;
grant execute on function public.get_unread_direct_message_count() to authenticated;

-- Admin: welcome stats, send-to-missing, official inbox, reply as
-- TheDayBoard. Every function is admin-checked.
create or replace function public.admin_welcome_stats()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'welcomeSent', (select count(*) from public.welcome_messages),
    'welcomeMissing', (select count(*) from public.user_profiles p
                       where p.is_active = true and p.id <> official
                         and not exists (select 1 from public.welcome_messages w where w.user_id = p.id)),
    'officialConversations', (select count(*) from public.direct_conversations c
                              where official in (c.user_one, c.user_two)),
    'officialReplies', (select count(*) from public.direct_messages m
                        join public.direct_conversations c on c.id = m.conversation_id
                        where official in (c.user_one, c.user_two) and m.sender_id <> official
                          and m.deleted_at is null),
    'officialUnreadReplies', (select count(*) from public.direct_messages m
                              join public.direct_conversations c on c.id = m.conversation_id
                              left join public.official_inbox_state s on s.conversation_id = c.id
                              where official in (c.user_one, c.user_two) and m.sender_id <> official
                                and m.deleted_at is null
                                and m.created_at > coalesce(s.last_read_at, '-infinity'::timestamptz))
  );
end;
$$;
revoke all on function public.admin_welcome_stats() from public, anon;
grant execute on function public.admin_welcome_stats() to authenticated;

create or replace function public.admin_send_welcome_to_missing()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
  target record;
  sent integer := 0;
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  for target in
    select p.id from public.user_profiles p
    where p.is_active = true and p.id <> official
      and not exists (select 1 from public.welcome_messages w where w.user_id = p.id)
  loop
    if public.ensure_welcome_message(target.id) then
      sent := sent + 1;
    end if;
  end loop;
  return sent;
end;
$$;
revoke all on function public.admin_send_welcome_to_missing() from public, anon;
grant execute on function public.admin_send_welcome_to_missing() to authenticated;

create or replace function public.admin_official_conversations()
returns table (
  conversation_id uuid, user_id uuid, username text, display_name text,
  avatar_url text, last_message text, last_message_at timestamptz,
  reply_count bigint, unread_replies bigint
)
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
    select c.id, p.id, p.username::text,
      coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
      p.avatar_url::text,
      (select m.body from public.direct_messages m where m.conversation_id = c.id and m.deleted_at is null
       order by m.created_at desc limit 1),
      (select max(m.created_at) from public.direct_messages m where m.conversation_id = c.id),
      (select count(*) from public.direct_messages m
       where m.conversation_id = c.id and m.sender_id <> official and m.deleted_at is null),
      (select count(*) from public.direct_messages m
       left join public.official_inbox_state s on s.conversation_id = c.id
       where m.conversation_id = c.id and m.sender_id <> official and m.deleted_at is null
         and m.created_at > coalesce(s.last_read_at, '-infinity'::timestamptz))
    from public.direct_conversations c
    join public.user_profiles p
      on p.id = case when c.user_one = official then c.user_two else c.user_one end
    where official in (c.user_one, c.user_two)
      and exists (select 1 from public.direct_messages m
                  where m.conversation_id = c.id and m.sender_id <> official
                    and m.deleted_at is null)
    order by coalesce((select max(m.created_at) from public.direct_messages m where m.conversation_id = c.id), c.created_at) desc;
end;
$$;
revoke all on function public.admin_official_conversations() from public, anon;
grant execute on function public.admin_official_conversations() to authenticated;

create or replace function public.admin_official_messages(p_conversation_id uuid)
returns table (
  id bigint, sender_id uuid, username text, is_official boolean,
  body text, created_at timestamptz, deleted_at timestamptz
)
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not exists (select 1 from public.direct_conversations c
                 where c.id = p_conversation_id and official in (c.user_one, c.user_two)) then
    raise exception 'Official conversation not found.';
  end if;
  return query
    select m.id, m.sender_id, p.username::text, m.sender_id = official,
      m.body, m.created_at, m.deleted_at
    from public.direct_messages m
    left join public.user_profiles p on p.id = m.sender_id
    where m.conversation_id = p_conversation_id
    order by m.created_at asc, m.id asc
    limit 500;
end;
$$;
revoke all on function public.admin_official_messages(uuid) from public, anon;
grant execute on function public.admin_official_messages(uuid) to authenticated;

create or replace function public.admin_send_official_message(p_conversation_id uuid, p_body text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
  message bigint;
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'Message text is outside the allowed length.';
  end if;
  if not exists (select 1 from public.direct_conversations c
                 where c.id = p_conversation_id and official in (c.user_one, c.user_two)) then
    raise exception 'Official conversation not found.';
  end if;
  insert into public.direct_messages (conversation_id, sender_id, body, is_welcome)
  values (p_conversation_id, official, trim(p_body), false)
  returning id into message;
  insert into public.official_inbox_state (conversation_id, last_read_at)
  values (p_conversation_id, now())
  on conflict (conversation_id) do update set last_read_at = now();
  return message;
end;
$$;
revoke all on function public.admin_send_official_message(uuid, text) from public, anon;
grant execute on function public.admin_send_official_message(uuid, text) to authenticated;

create or replace function public.admin_mark_official_conversation_read(p_conversation_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  official uuid := public.official_user_id();
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  if not exists (select 1 from public.direct_conversations c
                 where c.id = p_conversation_id and official in (c.user_one, c.user_two)) then
    raise exception 'Official conversation not found.';
  end if;
  insert into public.official_inbox_state (conversation_id, last_read_at)
  values (p_conversation_id, now())
  on conflict (conversation_id) do update set last_read_at = now();
end;
$$;
revoke all on function public.admin_mark_official_conversation_read(uuid) from public, anon;
grant execute on function public.admin_mark_official_conversation_read(uuid) to authenticated;

-- Current users: everyone active gets the welcome once, right now.
do $$
declare
  official uuid := public.official_user_id();
  target record;
begin
  for target in
    select p.id from public.user_profiles p
    where p.is_active = true and p.id <> official
  loop
    perform public.ensure_welcome_message(target.id);
  end loop;
end $$;

notify pgrst, 'reload schema';
