-- Global incoming calls + call features (screen share, ringtone,
-- camera-off state). Media stays peer-to-peer; feature signals only
-- carry small state (camera on/off, screen-share usage for Admin stats).
insert into public.site_settings (key, value) values
  ('private_message_call_screen_share_enabled', 'true'),
  ('private_message_call_ringtone_enabled', 'true')
on conflict (key) do nothing;

alter table public.direct_call_signals
  drop constraint if exists direct_call_signals_kind_check;
alter table public.direct_call_signals
  add constraint direct_call_signals_kind_check
  check (kind in ('candidate', 'feature'));

-- Admin call stats gain a screen-share count.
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
                     where kind = 'feature' and payload ->> 'feature' = 'screen_share')
  );
end;
$$;

revoke all on function public.admin_direct_call_stats() from public, anon;
grant execute on function public.admin_direct_call_stats() to authenticated;
