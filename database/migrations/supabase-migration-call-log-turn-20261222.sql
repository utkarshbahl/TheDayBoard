-- Call log inside the chat timeline + free TURN relay switch.
-- The log reads finished direct_calls rows directly (participant-only
-- RLS already applies); no message row is written when a call ends.
-- TURN relay credentials are the shared public Open Relay entries in
-- scripts/config.js (free, no SLA); Admin can switch the relay off.
insert into public.site_settings (key, value) values
  ('private_message_call_log_enabled', 'true'),
  ('private_message_call_turn_enabled', 'true')
on conflict (key) do nothing;

create index if not exists direct_calls_conversation_created_idx
  on public.direct_calls (conversation_id, created_at desc);

-- Admin call stats gain the finished-call (chat log) count.
create or replace function public.admin_direct_call_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.direct_calls),
    'today', (select count(*) from public.direct_calls
              where (created_at at time zone 'Asia/Kolkata')::date = ist_today),
    'live', (select count(*) from public.direct_calls where status in ('ringing', 'accepted')),
    'voice', (select count(*) from public.direct_calls where kind = 'voice'),
    'video', (select count(*) from public.direct_calls where kind = 'video'),
    'answered', (select count(*) from public.direct_calls where answered_at is not null),
    'missedOrDeclined', (select count(*) from public.direct_calls where status in ('missed', 'declined', 'cancelled')),
    'avgSeconds', coalesce((select round(avg(extract(epoch from (ended_at - answered_at))))
                            from public.direct_calls
                            where answered_at is not null and ended_at is not null), 0),
    'screenShares', (select count(distinct call_id) from public.direct_call_signals
                     where kind = 'feature' and payload ->> 'feature' = 'screen_share'),
    'callLogs', (select count(*) from public.direct_calls
                 where status in ('declined', 'cancelled', 'missed', 'ended', 'failed'))
  );
end;
$$;

revoke all on function public.admin_direct_call_stats() from public, anon;
grant execute on function public.admin_direct_call_stats() to authenticated;
