-- Call captions (v372).
-- Live captions during direct and group calls: each person who turns
-- captions on transcribes their own microphone in their browser and
-- the text is broadcast live to the call only. Caption text is never
-- stored anywhere -- this migration only adds the Admin toggle and a
-- usage counter (turned-on count per IST day plus a lifetime total
-- that is never decremented).

insert into public.site_settings (key, value) values
  ('private_message_call_captions_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day captions were turned on. No user ids, no text.
create table if not exists public.call_caption_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.call_caption_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.record_call_caption_use()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_call_captions_enabled'
               and value = 'false') then
    raise exception 'Call captions are currently turned off';
  end if;
  insert into public.call_caption_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.call_caption_daily.uses + 1;
  perform public.bump_lifetime_stat('call_captions_on');
end;
$$;
revoke all on function public.record_call_caption_use()
  from public, anon;
grant execute on function public.record_call_caption_use()
  to authenticated;

-- Admin stats: lifetime total never drops; today is the IST day count.
create or replace function public.admin_call_caption_stats()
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
    'captionsTotal', public.lifetime_stat('call_captions_on'),
    'captionsToday', coalesce(
      (select uses from public.call_caption_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_call_caption_stats()
  from public, anon;
grant execute on function public.admin_call_caption_stats()
  to authenticated;

notify pgrst, 'reload schema';
