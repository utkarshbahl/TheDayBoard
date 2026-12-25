-- Messages search inside a conversation (v385).
-- Searching needs a signed-in account, so the record RPC is
-- authenticated-only; it only bumps counters (the query text is
-- never sent or stored) and is blocked when the Admin toggle is
-- off. Lifetime total is never decremented. Follows the Split
-- share (v384) pattern.

insert into public.site_settings (key, value) values
  ('private_message_thread_search_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day a chat search ran. No user ids, no query text.
create table if not exists public.message_thread_search_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.message_thread_search_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_message_thread_search()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'private_message_thread_search_enabled'
               and value = 'false') then
    raise exception 'Chat search is currently turned off';
  end if;
  insert into public.message_thread_search_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.message_thread_search_daily.uses + 1;
  perform public.bump_lifetime_stat('message_thread_searches');
end;
$$;
revoke all on function public.record_message_thread_search()
  from public, anon;
grant execute on function public.record_message_thread_search()
  to authenticated;

-- Admin stats: lifetime total never drops; today is the IST day count.
create or replace function public.admin_message_thread_search_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'threadSearchesTotal', public.lifetime_stat('message_thread_searches'),
    'threadSearchesToday', coalesce(
      (select uses from public.message_thread_search_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_message_thread_search_stats()
  from public, anon;
grant execute on function public.admin_message_thread_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
