-- Split settle nudge (v388).
-- Plain-text Nudge on a Balances row where a linked @username friend
-- owes you. send_split_nudge atomically rate-limits (once per IST day
-- per sender/recipient pair, central SPLIT_NUDGE.rateLimitPerDayPerPair)
-- and inserts one existing-system direct message. Name-only friends
-- have no profile, so they can never be nudged. Lifetime total is
-- never decremented.

insert into public.site_settings (key, value) values
  ('split_nudge_enabled', 'true')
on conflict (key) do nothing;

-- Rate-limit ledger: one row per pair per IST day. No message text.
create table if not exists public.split_nudges (
  sender_id uuid not null,
  recipient_id uuid not null,
  day date not null,
  amount numeric not null check (amount > 0),
  created_at timestamptz not null default now(),
  primary key (sender_id, recipient_id, day)
);
alter table public.split_nudges enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create table if not exists public.split_nudge_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.split_nudge_daily enable row level security;
-- No policies: direct access denied; the RPCs below are the only route.

create or replace function public.send_split_nudge(
  p_to_user uuid, p_amount numeric, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_conversation uuid;
  v_inserted integer;
begin
  if v_sender is null then
    raise exception 'Sign in required';
  end if;
  if p_to_user is null or p_to_user = v_sender
     or p_amount is null or p_amount <= 0
     or p_message is null or char_length(trim(p_message)) not between 1 and 500 then
    return jsonb_build_object('status', 'invalid');
  end if;
  if exists (select 1 from public.site_settings
             where key in ('split_nudge_enabled', 'split_enabled',
                           'private_messages_enabled')
               and value = 'false') then
    return jsonb_build_object('status', 'disabled');
  end if;
  -- Only real @username users can be nudged (typed names have no profile).
  if not exists (select 1 from public.user_profiles
                 where id = p_to_user and username is not null) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not exists (select 1 from public.user_profiles
                 where id = v_sender and username is not null) then
    return jsonb_build_object('status', 'invalid');
  end if;

  insert into public.split_nudges (sender_id, recipient_id, day, amount)
  values (v_sender, p_to_user, v_today, round(p_amount, 2))
  on conflict (sender_id, recipient_id, day) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  insert into public.direct_conversations (user_one, user_two)
  values (least(v_sender, p_to_user), greatest(v_sender, p_to_user))
  on conflict (user_one, user_two) do nothing;
  select id into v_conversation from public.direct_conversations
   where user_one = least(v_sender, p_to_user)
     and user_two = greatest(v_sender, p_to_user);

  insert into public.direct_messages (conversation_id, sender_id, body)
  values (v_conversation, v_sender, trim(p_message));

  insert into public.split_nudge_daily (day, uses)
  values (v_today, 1)
  on conflict (day) do update
    set uses = public.split_nudge_daily.uses + 1;
  perform public.bump_lifetime_stat('split_nudges');
  return jsonb_build_object('status', 'sent');
end;
$$;
revoke all on function public.send_split_nudge(uuid, numeric, text)
  from public, anon;
grant execute on function public.send_split_nudge(uuid, numeric, text)
  to authenticated;

create or replace function public.admin_split_nudge_stats()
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
    'splitNudgesTotal', public.lifetime_stat('split_nudges'),
    'splitNudgesToday', coalesce(
      (select uses from public.split_nudge_daily where day = ist_today), 0)
  );
end;
$$;
revoke all on function public.admin_split_nudge_stats()
  from public, anon;
grant execute on function public.admin_split_nudge_stats()
  to authenticated;

notify pgrst, 'reload schema';
