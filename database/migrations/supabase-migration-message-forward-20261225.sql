-- Forward message (v394): forward a text message to another existing
-- conversation the caller already takes part in. Server-side checks
-- throughout: Admin switch, caller in both conversations, source not
-- deleted, target different from source. Text only; attachments
-- never move. Lifetime total is never decremented.

insert into public.site_settings (key, value) values
  ('private_message_forward_enabled', 'true')
on conflict (key) do nothing;

-- One row per IST day a message was forwarded. No user ids, no text.
create table if not exists public.message_forward_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.message_forward_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.forward_direct_message(
  p_message_id bigint, p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender uuid := auth.uid();
  v_body text;
  v_source uuid;
  v_new_id bigint;
begin
  if v_sender is null then
    raise exception 'Sign in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('private_message_forward_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  select m.body, m.conversation_id into v_body, v_source
    from public.direct_messages m
    join public.direct_conversations c on c.id = m.conversation_id
   where m.id = p_message_id
     and m.deleted_at is null
     and char_length(trim(m.body)) between 1 and 2000
     and public.can_access_direct_conversation(c.user_one, c.user_two);
  if v_body is null or p_conversation_id is null
     or p_conversation_id = v_source then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not exists (select 1 from public.direct_conversations c
                  where c.id = p_conversation_id
                    and public.can_access_direct_conversation(
                          c.user_one, c.user_two)) then
    return jsonb_build_object('status', 'invalid');
  end if;
  insert into public.direct_messages (conversation_id, sender_id, body)
  values (p_conversation_id, v_sender, v_body)
  returning id into v_new_id;
  insert into public.message_forward_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.message_forward_daily.uses + 1;
  perform public.bump_lifetime_stat('message_forwards');
  return jsonb_build_object('status', 'sent', 'messageId', v_new_id);
end;
$$;
revoke all on function public.forward_direct_message(bigint, uuid)
  from public, anon;
grant execute on function public.forward_direct_message(bigint, uuid)
  to authenticated;

create or replace function public.admin_message_forward_stats()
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
    'forwardedTotal', public.lifetime_stat('message_forwards'),
    'forwardedToday', coalesce(
      (select uses from public.message_forward_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_message_forward_stats()
  from public, anon;
grant execute on function public.admin_message_forward_stats()
  to authenticated;

notify pgrst, 'reload schema';
