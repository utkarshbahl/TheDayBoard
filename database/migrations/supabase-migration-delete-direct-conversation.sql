-- Run in the Supabase SQL Editor after supabase-migration-private-messages.sql.
-- Allows either participant to permanently delete their shared conversation.

create or replace function public.delete_direct_conversation(p_conversation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_count integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required to delete a conversation.';
  end if;

  delete from public.direct_conversations
  where id = p_conversation_id
    and auth.uid() in (user_one, user_two);
  get diagnostics removed_count = row_count;

  if removed_count = 0 then
    raise exception 'Conversation not found or you do not have permission to delete it.';
  end if;

  return true;
end;
$$;

revoke all on function public.delete_direct_conversation(uuid) from public, anon;
grant execute on function public.delete_direct_conversation(uuid) to authenticated;

notify pgrst, 'reload schema';
