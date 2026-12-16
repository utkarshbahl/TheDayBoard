-- Run in the Supabase SQL Editor after supabase-migration-private-messages.sql.
-- Private messages are retained for seven days, then physically deleted.

create index if not exists direct_messages_created_at_retention_idx
  on public.direct_messages (created_at);

create or replace function public.cleanup_expired_direct_messages()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_count bigint;
begin
  delete from public.direct_messages
  where created_at < now() - interval '7 days';
  get diagnostics removed_count = row_count;
  return removed_count;
end;
$$;

revoke all on function public.cleanup_expired_direct_messages() from public, anon, authenticated;

create or replace function public.cleanup_direct_messages_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.cleanup_expired_direct_messages();
  return null;
end;
$$;

drop trigger if exists direct_messages_cleanup_expired on public.direct_messages;
create trigger direct_messages_cleanup_expired
  after insert on public.direct_messages
  for each statement execute function public.cleanup_direct_messages_after_insert();

do $$
declare
  existing_job_id bigint;
begin
  if to_regclass('cron.job') is null then
    raise notice 'Enable the pg_cron extension in Supabase to schedule daily direct-message cleanup.';
    return;
  end if;

  execute 'select jobid from cron.job where jobname = $1'
    into existing_job_id
    using 'cleanup-expired-direct-messages';
  if existing_job_id is not null then
    execute 'select cron.unschedule($1)' using existing_job_id;
  end if;
  perform cron.schedule(
    'cleanup-expired-direct-messages',
    '17 3 * * *',
    'select public.cleanup_expired_direct_messages();'
  );
end;
$$;

select public.cleanup_expired_direct_messages();

create or replace function public.list_direct_conversations()
returns table (conversation_id uuid, peer_id uuid, display_name text, username text, avatar_url text, last_message text, last_message_at timestamptz)
language sql security definer set search_path = '' as $$
  select c.id, p.id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    p.username::text, p.avatar_url::text,
    (select m.body from public.direct_messages m
      where m.conversation_id = c.id and m.created_at >= now() - interval '7 days'
      order by m.created_at desc limit 1),
    (select m.created_at from public.direct_messages m
      where m.conversation_id = c.id and m.created_at >= now() - interval '7 days'
      order by m.created_at desc limit 1)
  from public.direct_conversations c
  join public.user_profiles p on p.id = case when c.user_one = auth.uid() then c.user_two else c.user_one end
  where auth.uid() in (c.user_one, c.user_two) and p.is_active = true
  order by coalesce(
    (select max(m.created_at) from public.direct_messages m
      where m.conversation_id = c.id and m.created_at >= now() - interval '7 days'),
    c.created_at
  ) desc
$$;
revoke all on function public.list_direct_conversations() from public;
grant execute on function public.list_direct_conversations() to authenticated;

create or replace function public.admin_list_direct_messages()
returns table (id bigint, conversation_id uuid, sender_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() -> 'app_metadata' ->> 'role'), '') <> 'admin' then
    raise exception 'Administrator access required';
  end if;
  return query
  select m.id, m.conversation_id,
    coalesce(nullif(trim(p.display_name), ''), p.username, 'Student')::text,
    m.body, m.created_at
  from public.direct_messages m
  left join public.user_profiles p on p.id = m.sender_id
  where m.created_at >= now() - interval '7 days'
  order by m.created_at desc limit 200;
end;
$$;
revoke all on function public.admin_list_direct_messages() from public;
grant execute on function public.admin_list_direct_messages() to authenticated;

notify pgrst, 'reload schema';
