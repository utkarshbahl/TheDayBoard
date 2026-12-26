-- Messages chat folders (v470 BIG) + Dates copy event text
-- (v470 SMALL). Folders are own-only: each person creates,
-- renames and deletes their own custom folders, adds or removes
-- chats they can access (a chat can sit in several folders),
-- and filters their chat list to one folder. Nobody else sees
-- a folder or its chats, and Admin sees counts only, never
-- folder names. Copy event text is clipboard-only on the
-- device; only a count of copies is recorded, never which
-- date. Lifetime counters only ever grow; nothing is public.

insert into public.site_settings (key, value) values
  ('private_message_chat_folders_enabled', 'true'),
  ('dates_copy_event_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('message_chat_folders_created', 0),
  ('message_chat_folder_assignments', 0),
  ('dates_event_copies', 0)
on conflict (stat_key) do nothing;

create table if not exists public.message_chat_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index if not exists message_chat_folders_user_name_key
  on public.message_chat_folders (user_id, lower(btrim(name)));
alter table public.message_chat_folders enable row level security;
revoke all on public.message_chat_folders
  from public, anon, authenticated;

create table if not exists public.message_chat_folder_chats (
  folder_id uuid not null
    references public.message_chat_folders (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid not null
    references public.direct_conversations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (folder_id, conversation_id)
);
create index if not exists message_chat_folder_chats_user_idx
  on public.message_chat_folder_chats (user_id);
alter table public.message_chat_folder_chats enable row level security;
revoke all on public.message_chat_folder_chats
  from public, anon, authenticated;

-- Own folders with their chat ids, oldest folder first.
create or replace function public.my_message_chat_folders()
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  return jsonb_build_object('folders', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', f.id, 'name', f.name,
             'conversationIds', coalesce((
               select jsonb_agg(c.conversation_id order by c.created_at)
               from public.message_chat_folder_chats c
               where c.folder_id = f.id and c.user_id = v_me),
               '[]'::jsonb))
           order by f.created_at, f.name)
    from public.message_chat_folders f
    where f.user_id = v_me), '[]'::jsonb));
end;
$$;
revoke all on function public.my_message_chat_folders()
  from public, anon;
grant execute on function public.my_message_chat_folders()
  to authenticated;

-- Create an own folder. Off blocks creating; saved folders stay.
create or replace function public.create_message_chat_folder(
  p_name text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(v_name) not between 1 and 40 then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_chat_folders_enabled'
               and value = 'false') then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.message_chat_folders
             where user_id = v_me
               and lower(btrim(name)) = lower(v_name)) then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;
  insert into public.message_chat_folders (user_id, name)
  values (v_me, v_name)
  returning id into v_id;
  perform public.bump_lifetime_stat('message_chat_folders_created');
  perform public.bump_daily_stat('message_chat_folders_created');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.create_message_chat_folder(text)
  from public, anon;
grant execute on function public.create_message_chat_folder(text)
  to authenticated;

-- Rename an own folder (always works, even when turned off, so
-- a name can always be fixed).
create or replace function public.rename_message_chat_folder(
  p_folder uuid, p_name text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if char_length(v_name) not between 1 and 40 then
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from public.message_chat_folders
             where user_id = v_me and id <> p_folder
               and lower(btrim(name)) = lower(v_name)) then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;
  update public.message_chat_folders set name = v_name
   where id = p_folder and user_id = v_me;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.rename_message_chat_folder(uuid, text)
  from public, anon;
grant execute on function
  public.rename_message_chat_folder(uuid, text) to authenticated;

-- Delete an own folder; its chats are untouched (always works).
create or replace function public.delete_message_chat_folder(
  p_folder uuid)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  delete from public.message_chat_folders
   where id = p_folder and user_id = v_me;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.delete_message_chat_folder(uuid)
  from public, anon;
grant execute on function public.delete_message_chat_folder(uuid)
  to authenticated;

-- Add/remove one of your own chats to/from one of your own
-- folders. Adding needs the feature on and access to the chat;
-- removing always works. Only real additions are counted.
create or replace function public.set_message_chat_folder_chat(
  p_folder uuid, p_conversation uuid, p_in boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_added integer;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  if not exists (select 1 from public.message_chat_folders
                 where id = p_folder and user_id = v_me) then
    return jsonb_build_object('ok', false);
  end if;
  if coalesce(p_in, false) then
    if exists (select 1 from public.site_settings
               where key = 'private_message_chat_folders_enabled'
                 and value = 'false') then
      return jsonb_build_object('ok', false);
    end if;
    if not public.can_access_conversation(p_conversation) then
      return jsonb_build_object('ok', false);
    end if;
    insert into public.message_chat_folder_chats
      (folder_id, user_id, conversation_id)
    values (p_folder, v_me, p_conversation)
    on conflict do nothing;
    get diagnostics v_added = row_count;
    if v_added > 0 then
      perform public.bump_lifetime_stat(
        'message_chat_folder_assignments');
      perform public.bump_daily_stat(
        'message_chat_folder_assignments');
    end if;
  else
    delete from public.message_chat_folder_chats
     where folder_id = p_folder and user_id = v_me
       and conversation_id = p_conversation;
  end if;
  return jsonb_build_object('ok', true, 'in', coalesce(p_in, false));
end;
$$;
revoke all on function
  public.set_message_chat_folder_chat(uuid, uuid, boolean)
  from public, anon;
grant execute on function
  public.set_message_chat_folder_chat(uuid, uuid, boolean)
  to authenticated;

create or replace function public.admin_message_chat_folders_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'chatFoldersNow', (select count(*)
      from public.message_chat_folders),
    'chatFolderPeople', (select count(distinct user_id)
      from public.message_chat_folders),
    'chatFolderChatsNow', (select count(*)
      from public.message_chat_folder_chats),
    'chatFoldersCreated',
      public.lifetime_stat('message_chat_folders_created'),
    'chatFoldersCreatedToday',
      public.daily_stat('message_chat_folders_created'),
    'chatFolderAssignments',
      public.lifetime_stat('message_chat_folder_assignments'));
end;
$$;
revoke all on function public.admin_message_chat_folders_stats()
  from public, anon;
grant execute on function public.admin_message_chat_folders_stats()
  to authenticated;

-- Count-only: an event text copy happened, never which date.
create or replace function public.record_dates_copy_event()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'dates_copy_event_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('dates_event_copies');
  perform public.bump_daily_stat('dates_event_copies');
end;
$$;
revoke all on function public.record_dates_copy_event() from public;
grant execute on function public.record_dates_copy_event()
  to anon, authenticated;

create or replace function public.admin_dates_copy_event_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesEventCopies', public.lifetime_stat('dates_event_copies'),
    'datesEventCopiesToday', public.daily_stat('dates_event_copies'));
end;
$$;
revoke all on function public.admin_dates_copy_event_stats()
  from public, anon;
grant execute on function public.admin_dates_copy_event_stats()
  to authenticated;

notify pgrst, 'reload schema';
