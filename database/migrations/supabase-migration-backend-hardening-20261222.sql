-- Backend hardening (2026-12-22): logic/security only, no UI change.
-- 1. Laundry: a duplicate permissive UPDATE policy (qual=true) OR-ed
--    with the staff/admin policy, so any signed-in user could update
--    the laundry counter. Drop it; staff/admin policy remains.
drop policy if exists "Signed-in staff can update the laundry status" on public.laundry_status;

-- 2. Jam: queue/chat/members were readable by any signed-in user and
--    chat insert did not require membership. Member/host or admin only.
drop policy if exists "Signed-in users see queue" on public.listening_queue;
create policy "Room members see queue" on public.listening_queue
  for select to authenticated
  using (public.is_listening_member(room_code)
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Signed-in users see room chat" on public.listening_messages;
create policy "Room members see room chat" on public.listening_messages
  for select to authenticated
  using (public.is_listening_member(room_code)
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Signed-in users see Jam members" on public.listening_members;
create policy "Room members see Jam members" on public.listening_members
  for select to authenticated
  using (public.is_listening_member(room_code)
    or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Users send own room chat" on public.listening_messages;
create policy "Room members send own room chat" on public.listening_messages
  for insert to authenticated
  with check (sender_id = (select auth.uid())
    and public.is_listening_member(room_code));

-- 3. Jam member identity is server-derived: clients cannot spoof the
--    @username label or claim is_host.
create or replace function public.derive_listening_member_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select '@' || p.username into new.display_name
  from public.user_profiles p where p.id = new.user_id;
  new.display_name := coalesce(new.display_name, 'Listener');
  select (r.host_id = new.user_id) into new.is_host
  from public.listening_rooms r where r.code = new.room_code;
  new.is_host := coalesce(new.is_host, false);
  new.last_seen_at := now();
  return new;
end;
$$;
drop trigger if exists listening_members_derive_identity on public.listening_members;
create trigger listening_members_derive_identity
  before insert or update on public.listening_members
  for each row execute function public.derive_listening_member_identity();

-- 4. Direct messages: the UPDATE policy required the message to be
--    inside the edit window, which also blocked deleting older
--    messages (zero rows, no error). Window now enforced in the
--    trigger's edit branch only; delete works any time.
drop policy if exists "Senders edit own recent direct messages" on public.direct_messages;
create policy "Senders edit or delete own direct messages" on public.direct_messages
  for update to authenticated
  using (sender_id = (select auth.uid()) and deleted_at is null
    and exists (select 1 from public.user_profiles p
      where p.id = (select auth.uid()) and p.is_active = true
        and nullif(trim(p.username), '') is not null))
  with check (sender_id = (select auth.uid())
    and exists (select 1 from public.user_profiles p
      where p.id = (select auth.uid()) and p.is_active = true
        and nullif(trim(p.username), '') is not null));

create or replace function public.protect_direct_message_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  edit_window_minutes integer;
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
    select case when value ~ '^[0-9]{1,4}$' then least(value::integer, 1440) end
      into edit_window_minutes
      from public.site_settings where key='private_message_edit_window_minutes';
    if old.created_at <= now() - make_interval(mins => coalesce(edit_window_minutes, 15)) then
      raise exception 'The edit window for this message has closed.';
    end if;
    if char_length(trim(new.body)) not between 1 and 2000 then raise exception 'Message text is outside the allowed length.'; end if;
    new.edited_at := now();
  end if;
  return new;
end;
$$;

-- 5. One-time message-push claim (api/push.js): replaying the push
--    action for the same message must not send again.
alter table public.direct_messages
  add column if not exists push_claimed_at timestamptz;

-- 6. Dead backend from removed features (AI chatbot, community chat,
--    Admin data monitor, delete-own-account): drop functions/settings.
drop function if exists public.get_chatbot_analytics();
drop function if exists public.prepare_community_chat_message();
drop function if exists public.admin_restrict_community_chat_user(uuid, integer);
drop function if exists public.admin_get_site_insights(integer);
drop function if exists public.delete_own_account();
delete from public.site_settings
  where key like 'chatbot%' or key in ('community_chat_enabled', 'split_upi_enabled');

-- 7. Profile display name bound (rendered in other users' Split etc).
alter table public.user_profiles
  drop constraint if exists user_profiles_display_name_length;
alter table public.user_profiles
  add constraint user_profiles_display_name_length
  check (display_name is null or char_length(display_name) <= 80);

-- 8. Game presence: server timestamp + server-derived @label, so a
--    client cannot future-date itself "live" or spoof a name in Admin.
create or replace function public.derive_game_presence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select '@' || p.username into new.display_name
  from public.user_profiles p where p.id = new.user_id;
  new.display_name := coalesce(new.display_name, 'Player');
  new.last_seen_at := now();
  return new;
end;
$$;
drop trigger if exists game_presence_derive on public.game_presence;
create trigger game_presence_derive
  before insert or update on public.game_presence
  for each row execute function public.derive_game_presence();

-- 9. Split shared records: participants/parties must be real profiles,
--    amounts sane, creator must be involved. Stops fake expenses or
--    settlements being injected into another user's balances.
create or replace function public.validate_split_shared_expense()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.amount is null or new.amount <= 0 or new.amount > 10000000 then
    raise exception 'Invalid expense amount.';
  end if;
  if new.participant_ids is null or array_length(new.participant_ids, 1) is null
     or array_length(new.participant_ids, 1) > 50 then
    raise exception 'Invalid participants.';
  end if;
  if not (new.created_by = any (new.participant_ids)) then
    raise exception 'Creator must be a participant.';
  end if;
  if exists (
    select 1 from unnest(new.participant_ids) as pid
    where not exists (select 1 from public.user_profiles p where p.id = pid)
  ) then
    raise exception 'Unknown participant.';
  end if;
  if new.paid_by is not null and not (new.paid_by = any (new.participant_ids)) then
    raise exception 'Payer must be a participant.';
  end if;
  -- Dedupe participants server-side.
  select array_agg(distinct pid) into new.participant_ids
  from unnest(new.participant_ids) as pid;
  return new;
end;
$$;
drop trigger if exists split_shared_expenses_validate on public.split_shared_expenses;
create trigger split_shared_expenses_validate
  before insert or update on public.split_shared_expenses
  for each row execute function public.validate_split_shared_expense();

create or replace function public.validate_split_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.amount is null or new.amount <= 0 or new.amount > 10000000 then
    raise exception 'Invalid settlement amount.';
  end if;
  if new.from_user = new.to_user then
    raise exception 'Settlement parties must differ.';
  end if;
  if not exists (select 1 from public.user_profiles p where p.id = new.from_user)
     or not exists (select 1 from public.user_profiles p where p.id = new.to_user) then
    raise exception 'Unknown settlement party.';
  end if;
  return new;
end;
$$;
drop trigger if exists split_shared_settlements_validate on public.split_shared_settlements;
create trigger split_shared_settlements_validate
  before insert or update on public.split_shared_settlements
  for each row execute function public.validate_split_settlement();

-- 10. Page-view inserts: bound the path so anonymous spam cannot bloat
--     rows with arbitrary payloads.
drop policy if exists "Visitors can record anonymous page views" on public.site_page_views;
create policy "Visitors can record anonymous page views" on public.site_page_views
  for insert to anon, authenticated
  with check (char_length(page_path) between 1 and 200 and page_path like '/%');

-- 11. Scheduled cleanup: message retention function already exists but
--     pg_cron was never enabled, so it never ran. Also clear expired
--     Jam rooms, bus shares and stale game presence daily.
create or replace function public.cleanup_expired_site_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.cleanup_expired_direct_messages();
  delete from public.listening_rooms where expires_at <= now();
  delete from public.bus_live_shares where expires_at <= now();
  delete from public.game_presence where last_seen_at < now() - interval '1 day';
end;
$$;
revoke all on function public.cleanup_expired_site_data() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule('cleanup-expired-site-data')
    where exists (select 1 from cron.job where jobname = 'cleanup-expired-site-data');
  perform cron.schedule('cleanup-expired-site-data', '17 3 * * *',
    'select public.cleanup_expired_site_data()');
exception when others then
  raise notice 'pg_cron unavailable: %', sqlerrm;
end;
$$;
