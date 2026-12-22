-- Remove the TheDayBoard welcome message / official account completely:
-- UI and Admin controls are gone in the same batch; here the official
-- conversations and messages, the locked official account, its
-- settings, tables, functions, trigger and the is_welcome column go,
-- and the message/call guards return to their pre-welcome form.

-- Restore the pre-welcome guards (no official-account branches).
create or replace function public.prepare_direct_message()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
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

create or replace function public.prepare_direct_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.caller_id is distinct from auth.uid() then
    raise exception 'You can only start calls as yourself.';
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

create or replace function public.cleanup_expired_direct_messages()
returns bigint language plpgsql security definer set search_path = '' as $$
declare removed_count bigint; retention_days integer;
begin
  select greatest(1, least(3650, coalesce((case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end),7))) into retention_days
    from public.site_settings where key='private_message_retention_days';
  retention_days := coalesce(retention_days,7);
  delete from public.direct_messages where created_at < now() - make_interval(days => retention_days);
  get diagnostics removed_count = row_count;
  return removed_count;
end;
$$;
revoke all on function public.cleanup_expired_direct_messages() from public, anon, authenticated;

create or replace function public.list_direct_conversations()
returns table (conversation_id uuid, peer_id uuid, display_name text, username text, avatar_url text, last_message text, last_message_at timestamptz, unread_count bigint)
language sql security definer set search_path = '' as $$
  select c.id, p.id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.username::text, p.avatar_url::text,
    (select m.body from public.direct_messages m where m.conversation_id=c.id
      and m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7))
      order by m.created_at desc limit 1),
    (select m.created_at from public.direct_messages m where m.conversation_id=c.id
      and m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7))
      order by m.created_at desc limit 1),
    (select count(*) from public.direct_messages m where m.conversation_id=c.id and m.sender_id<>auth.uid()
      and m.created_at > case when c.user_one=auth.uid() then c.last_read_one_at else c.last_read_two_at end
      and m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7)))
  from public.direct_conversations c
  join public.user_profiles p on p.id=case when c.user_one=auth.uid() then c.user_two else c.user_one end
  where auth.uid() in (c.user_one,c.user_two) and p.is_active=true
  order by coalesce((select max(m.created_at) from public.direct_messages m where m.conversation_id=c.id
    and m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7))),c.created_at) desc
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
    and m.created_at >= now() - make_interval(days => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,3650) end from public.site_settings where key='private_message_retention_days'),7))
$$;
revoke all on function public.get_unread_direct_message_count() from public, anon;
grant execute on function public.get_unread_direct_message_count() to authenticated;

-- Stop new welcome messages first, then remove every trace.
drop trigger if exists user_profiles_send_welcome on public.user_profiles;

delete from public.direct_conversations
where '00000000-0000-4000-8000-000000000001'::uuid in (user_one, user_two);

drop table if exists public.welcome_messages;
drop table if exists public.official_inbox_state;

alter table public.direct_messages drop column if exists is_welcome;

delete from public.site_settings
where key in ('private_message_welcome_enabled', 'private_message_welcome_text');

drop function if exists public.ensure_welcome_message(uuid);
drop function if exists public.send_welcome_on_profile();
drop function if exists public.admin_welcome_stats();
drop function if exists public.admin_send_welcome_to_missing();
drop function if exists public.admin_official_conversations();
drop function if exists public.admin_official_messages(uuid);
drop function if exists public.admin_official_messages(uuid, integer, integer);
drop function if exists public.admin_send_official_message(uuid, text);
drop function if exists public.admin_mark_official_conversation_read(uuid);
drop function if exists public.delete_official_message(bigint);
drop function if exists public.official_user_id();

delete from public.user_profiles
where id = '00000000-0000-4000-8000-000000000001'::uuid;
delete from auth.users
where id = '00000000-0000-4000-8000-000000000001'::uuid;

notify pgrst, 'reload schema';
