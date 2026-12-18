-- Apply after the private messages, unread, retention, and realtime migrations.
-- The client reads limits from site_settings so product limits can be changed
-- without editing or redeploying the application.

insert into public.site_settings (key, value) values
  ('private_message_retention_days', '7'),
  ('private_message_attachment_max_bytes', '10485760'),
  ('private_message_attachment_mime_types', 'image/jpeg,image/png,image/webp,application/pdf'),
  ('private_message_max_attachments_per_message', '5'),
  ('private_message_history_page_size', '50'),
  ('private_message_edit_window_minutes', '15'),
  ('private_message_attachment_url_ttl_seconds', '3600'),
  ('private_message_attachments_enabled', 'true'),
  ('private_message_replies_enabled', 'true'),
  ('private_message_reactions_enabled', 'true'),
  ('private_message_editing_enabled', 'true'),
  ('private_message_deletion_enabled', 'true'),
  ('private_message_archive_enabled', 'true'),
  ('private_message_mute_enabled', 'true'),
  ('private_message_conversation_deletion_enabled', 'true'),
  ('private_message_inbox_search_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.direct_conversation_preferences (
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  is_archived boolean not null default false,
  is_muted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
alter table public.direct_conversation_preferences enable row level security;
drop policy if exists "Users manage own conversation preferences" on public.direct_conversation_preferences;
create policy "Users manage own conversation preferences" on public.direct_conversation_preferences
for all to authenticated using (
  user_id = auth.uid() and exists (
    select 1 from public.direct_conversations c where c.id = conversation_id
      and auth.uid() in (c.user_one, c.user_two)
  )
) with check (
  user_id = auth.uid() and exists (
    select 1 from public.direct_conversations c where c.id = conversation_id
      and auth.uid() in (c.user_one, c.user_two)
  )
);
grant select, insert, update, delete on public.direct_conversation_preferences to authenticated;
create or replace function public.guard_direct_conversation_preferences()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_archived and (tg_op = 'INSERT' or new.is_archived is distinct from old.is_archived)
     and exists (select 1 from public.site_settings where key='private_message_archive_enabled' and value='false') then
    raise exception 'Conversation archiving is currently disabled.';
  end if;
  if new.is_muted and (tg_op = 'INSERT' or new.is_muted is distinct from old.is_muted)
     and exists (select 1 from public.site_settings where key='private_message_mute_enabled' and value='false') then
    raise exception 'Conversation muting is currently disabled.';
  end if;
  return new;
end;
$$;
drop trigger if exists direct_conversation_preferences_guard on public.direct_conversation_preferences;
create trigger direct_conversation_preferences_guard before insert or update on public.direct_conversation_preferences
for each row execute function public.guard_direct_conversation_preferences();

alter table public.direct_messages
  add column if not exists edited_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists reply_to_id bigint,
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_type text,
  add column if not exists attachment_size bigint;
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
drop trigger if exists direct_message_validate_enhancements on public.direct_messages;
create trigger direct_message_validate_enhancements before insert on public.direct_messages
for each row execute function public.validate_direct_message_enhancements();
drop policy if exists "Participants can send direct messages" on public.direct_messages;
create policy "Participants can send direct messages" on public.direct_messages
for insert to authenticated with check (
  sender_id=auth.uid()
  and char_length(trim(body)) between 1 and 2000
  and exists (select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active=true and nullif(trim(p.username),'') is not null)
  and exists (select 1 from public.site_settings s where s.key='private_messages_enabled' and s.value='true')
  and exists (select 1 from public.direct_conversations c where c.id=conversation_id and public.can_access_direct_conversation(c.user_one,c.user_two))
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'direct_messages_reply_to_id_fkey') then
    alter table public.direct_messages add constraint direct_messages_reply_to_id_fkey
      foreign key (reply_to_id) references public.direct_messages(id) on delete set null;
  end if;
end $$;

create table if not exists public.direct_message_reactions (
  message_id bigint not null references public.direct_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reaction text not null,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, reaction),
  check (char_length(reaction) between 1 and 16)
);
alter table public.direct_message_reactions enable row level security;
drop policy if exists "Participants view message reactions" on public.direct_message_reactions;
create policy "Participants view message reactions" on public.direct_message_reactions for select to authenticated
using (exists (select 1 from public.direct_messages m join public.direct_conversations c on c.id=m.conversation_id
  where m.id=message_id and public.can_access_direct_conversation(c.user_one,c.user_two)));
drop policy if exists "Participants add own message reactions" on public.direct_message_reactions;
create policy "Participants add own message reactions" on public.direct_message_reactions for insert to authenticated
with check (user_id=auth.uid() and not exists (select 1 from public.site_settings where key='private_message_reactions_enabled' and value='false') and exists (select 1 from public.direct_messages m join public.direct_conversations c on c.id=m.conversation_id
  where m.id=message_id and public.can_access_direct_conversation(c.user_one,c.user_two)));
drop policy if exists "Users remove own message reactions" on public.direct_message_reactions;
create policy "Users remove own message reactions" on public.direct_message_reactions for delete to authenticated using (user_id=auth.uid());
grant select, insert, delete on public.direct_message_reactions to authenticated;
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='direct_message_reactions') then
    alter publication supabase_realtime add table public.direct_message_reactions;
  end if;
end;
$$;

create table if not exists public.direct_message_attachments (
  id bigint generated always as identity primary key,
  message_id bigint not null references public.direct_messages(id) on delete cascade,
  attachment_path text not null unique,
  attachment_name text not null,
  attachment_type text not null,
  attachment_size bigint not null check (attachment_size > 0),
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.direct_message_attachments enable row level security;
drop policy if exists "Participants read direct message attachments" on public.direct_message_attachments;
create policy "Participants read direct message attachments" on public.direct_message_attachments for select to authenticated
using (exists (
  select 1 from public.direct_messages m join public.direct_conversations c on c.id=m.conversation_id
  where m.id=message_id and m.deleted_at is null and public.can_access_direct_conversation(c.user_one,c.user_two)
));
drop policy if exists "Senders attach own uploaded files to messages" on public.direct_message_attachments;
create policy "Senders attach own uploaded files to messages" on public.direct_message_attachments for insert to authenticated
with check (
  uploaded_by=auth.uid()
  and not exists (select 1 from public.site_settings where key='private_message_attachments_enabled' and value='false')
  and attachment_path ~ ('^' || (select c.id::text from public.direct_messages m join public.direct_conversations c on c.id=m.conversation_id where m.id=message_id and m.sender_id=auth.uid()) || '/' || auth.uid()::text || '/[^/]+$')
  and exists (select 1 from public.direct_messages m join public.direct_conversations c on c.id=m.conversation_id
    where m.id=message_id and m.sender_id=auth.uid() and public.can_access_direct_conversation(c.user_one,c.user_two))
);
grant select, insert on public.direct_message_attachments to authenticated;
grant usage, select on sequence public.direct_message_attachments_id_seq to authenticated;
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='direct_message_attachments') then
    alter publication supabase_realtime add table public.direct_message_attachments;
  end if;
end;
$$;

-- Private bucket; object names are conversation/user/generated-name. The
-- storage bucket MIME and size settings are the authoritative upload limits.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('direct-message-attachments', 'direct-message-attachments', false, null, null)
on conflict (id) do update set public=false, file_size_limit=null, allowed_mime_types=null;
drop policy if exists "Conversation participants read message attachments" on storage.objects;
create policy "Conversation participants read message attachments" on storage.objects for select to authenticated
using (bucket_id='direct-message-attachments' and exists (
  select 1 from public.direct_messages m join public.direct_conversations c on c.id=m.conversation_id
  where m.deleted_at is null and public.can_access_direct_conversation(c.user_one,c.user_two)
    and (m.attachment_path=name or exists (select 1 from public.direct_message_attachments a where a.message_id=m.id and a.attachment_path=name))
));
drop policy if exists "Participants upload own message attachments" on storage.objects;
create policy "Participants upload own message attachments" on storage.objects for insert to authenticated
with check (bucket_id='direct-message-attachments'
  and not exists (select 1 from public.site_settings where key='private_message_attachments_enabled' and value='false')
  and case
    when coalesce(metadata->>'contentLength', metadata->>'size') ~ '^[0-9]+$'
    then coalesce(metadata->>'contentLength', metadata->>'size')::bigint <= coalesce((select case when value ~ '^[0-9]{1,18}$' then value::bigint end from public.site_settings where key='private_message_attachment_max_bytes'),10485760)
    else false
  end
  and coalesce(metadata->>'mimetype' = any(string_to_array(
    coalesce((select value from public.site_settings where key='private_message_attachment_mime_types'), ''), ','
  )), false)
  and (storage.foldername(name))[2]=auth.uid()::text and exists (
  select 1 from public.direct_conversations c
  where c.id=(storage.foldername(name))[1]::uuid and public.can_access_direct_conversation(c.user_one,c.user_two)
));
drop policy if exists "Users remove own message attachments" on storage.objects;
create policy "Users remove own message attachments" on storage.objects for delete to authenticated
using (bucket_id='direct-message-attachments' and (storage.foldername(name))[2]=auth.uid()::text);

-- Allow sender edits/deletes while preserving the existing participant RLS.
drop policy if exists "Senders edit own recent direct messages" on public.direct_messages;
create policy "Senders edit own recent direct messages" on public.direct_messages for update to authenticated
using (
  sender_id=auth.uid() and deleted_at is null
  and created_at > now() - make_interval(mins => coalesce((select case when value ~ '^[0-9]{1,4}$' then least(value::integer,1440) end from public.site_settings where key='private_message_edit_window_minutes'),15))
  and exists (select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active=true and nullif(trim(p.username),'') is not null)
)
with check (sender_id=auth.uid() and exists (select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active=true and nullif(trim(p.username),'') is not null));

create or replace function public.protect_direct_message_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or old.sender_id <> auth.uid() then raise exception 'You can only edit your own message.'; end if;
  if not exists (select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active=true and nullif(trim(p.username),'') is not null) then
    raise exception 'Create your profile and choose an @username before editing messages.';
  end if;
  if new.id <> old.id or new.conversation_id <> old.conversation_id or new.sender_id <> old.sender_id or new.created_at <> old.created_at
     or new.reply_to_id is distinct from old.reply_to_id or new.attachment_path is distinct from old.attachment_path
     or new.attachment_name is distinct from old.attachment_name or new.attachment_type is distinct from old.attachment_type
     or new.attachment_size is distinct from old.attachment_size then
    raise exception 'Message metadata cannot be changed.';
  end if;
  if old.deleted_at is not null then raise exception 'Deleted messages cannot be changed.'; end if;
  if new.deleted_at is not null then
    if exists (select 1 from public.site_settings where key='private_message_deletion_enabled' and value='false') then
      raise exception 'Message deletion is currently disabled.';
    end if;
    new.body := 'Message deleted';
    new.edited_at := old.edited_at;
  else
    if exists (select 1 from public.site_settings where key='private_message_editing_enabled' and value='false') then
      raise exception 'Message editing is currently disabled.';
    end if;
    if char_length(trim(new.body)) not between 1 and 2000 then raise exception 'Message text is outside the allowed length.'; end if;
    new.edited_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists direct_message_protect_update on public.direct_messages;
create trigger direct_message_protect_update before update on public.direct_messages
for each row execute function public.protect_direct_message_update();

-- Make retention configurable for the scheduled cleanup job.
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

create or replace function public.delete_direct_conversation(p_conversation_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare removed_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in is required to delete a conversation.'; end if;
  if exists (select 1 from public.site_settings where key='private_message_conversation_deletion_enabled' and value='false') then
    raise exception 'Conversation deletion is currently disabled.';
  end if;
  delete from public.direct_conversations where id=p_conversation_id and auth.uid() in (user_one,user_two);
  get diagnostics removed_count = row_count;
  if removed_count=0 then raise exception 'Conversation not found or you do not have permission to delete it.'; end if;
  return true;
end;
$$;
revoke all on function public.delete_direct_conversation(uuid) from public, anon;
grant execute on function public.delete_direct_conversation(uuid) to authenticated;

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

notify pgrst, 'reload schema';
