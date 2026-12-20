-- Delete a user completely: auth account + profile + all tied data.
-- Most public tables FK to auth.users ON DELETE CASCADE (profile, messages,
-- Jam rooms/members/queue/chat, games, split owner, bus, push, access logs).
-- This cleans the non-cascade references first, then deletes auth.users,
-- which cascades the rest. Storage object rows for the user are removed too.

create or replace function public._delete_user_completely(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_email text;
begin
  select email into target_email from auth.users where id = p_user_id;
  if not found then
    raise exception 'User not found';
  end if;

  -- Split shared data where the user is a participant/payer, not just creator
  -- (created_by already cascades, but rows created by others would orphan).
  delete from public.split_shared_settlements
   where from_user = p_user_id or to_user = p_user_id;
  delete from public.split_shared_expenses
   where paid_by = p_user_id or p_user_id = any (participant_ids);

  -- Jam stats events for rooms this user hosted (rooms themselves cascade).
  delete from public.listening_events
   where room_code in (select code from public.listening_rooms where host_id = p_user_id);
  delete from public.listening_history
   where room_code in (select code from public.listening_rooms where host_id = p_user_id);

  -- Uploaded files: avatars under <user_id>/..., message attachments owned.
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects
   where owner = p_user_id
      or (bucket_id = 'avatars' and name like p_user_id::text || '/%');

  -- Auth delete cascades profile/messages/Jam/games/split/bus/push/logs.
  delete from auth.users where id = p_user_id;
end;
$$;

revoke all on function public._delete_user_completely(uuid) from public, anon, authenticated;

-- Existing admin_delete_user audited into a table that was never created.
create table if not exists public.account_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  target_user_id uuid,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.account_audit_log enable row level security;
drop policy if exists "Admins read account audit log" on public.account_audit_log;
create policy "Admins read account audit log" on public.account_audit_log
  for select to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

create or replace function public.admin_delete_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin'
     or not public.is_active_user() then
    raise exception 'Only admins can manage user accounts';
  end if;
  if target_user_id is null then
    raise exception 'User required';
  end if;
  if target_user_id = (select auth.uid()) then
    raise exception 'Use Profile > Delete account to delete yourself';
  end if;
  perform public.audit_account_action('user_deleted', target_user_id);
  perform public._delete_user_completely(target_user_id);
end;
$$;

revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  perform public._delete_user_completely(uid);
end;
$$;

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
