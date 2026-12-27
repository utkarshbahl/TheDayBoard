-- Messages saved replies (v414 BIG) + Dates filter by type (v414
-- SMALL). Saved replies are own-only: each person saves their own
-- quick-reply templates and inserts one into the composer as plain
-- text; nobody else can read them. Dates filter is count-only: the
-- record RPC bumps counters, never which type was picked.

insert into public.site_settings (key, value) values
  ('private_message_saved_replies_enabled', 'true'),
  ('dates_type_filter_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.message_saved_replies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists message_saved_replies_user_idx
  on public.message_saved_replies (user_id, created_at);
alter table public.message_saved_replies enable row level security;
revoke all on public.message_saved_replies
  from public, anon, authenticated;

create table if not exists public.message_saved_replies_daily (
  day date primary key,
  saved bigint not null default 0 check (saved >= 0),
  used bigint not null default 0 check (used >= 0)
);
alter table public.message_saved_replies_daily enable row level security;
revoke all on public.message_saved_replies_daily
  from public, anon, authenticated;

create table if not exists public.dates_type_filter_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.dates_type_filter_daily enable row level security;
revoke all on public.dates_type_filter_daily
  from public, anon, authenticated;

-- Only the caller's own saved replies, oldest first, all of them.
create or replace function public.my_message_saved_replies()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object('replies', coalesce((
    select jsonb_agg(entry order by created_at)
    from (
      select created_at, jsonb_build_object(
        'id', id, 'body', body) as entry
      from public.message_saved_replies where user_id = v_me) page),
    '[]'::jsonb));
end;
$$;
revoke all on function public.my_message_saved_replies()
  from public, anon;
grant execute on function public.my_message_saved_replies()
  to authenticated;

create or replace function public.save_message_saved_reply(p_body text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_body text := trim(coalesce(p_body, ''));
  v_row public.message_saved_replies%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_saved_replies_enabled'
               and value = 'false') then
    raise exception 'Saved replies are currently turned off';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 500 then
    raise exception 'Keep a saved reply under 500 characters';
  end if;
  insert into public.message_saved_replies (user_id, body)
  values (v_me, v_body)
  returning * into v_row;
  insert into public.message_saved_replies_daily (day, saved)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set saved = public.message_saved_replies_daily.saved + 1;
  perform public.bump_lifetime_stat('message_saved_replies_saved');
  return jsonb_build_object('id', v_row.id, 'body', v_row.body);
end;
$$;
revoke all on function public.save_message_saved_reply(text)
  from public, anon;
grant execute on function public.save_message_saved_reply(text)
  to authenticated;

-- Removing your own saved reply always works, even if turned off.
create or replace function public.delete_message_saved_reply(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.message_saved_replies
   where id = p_id and user_id = v_me;
end;
$$;
revoke all on function public.delete_message_saved_reply(uuid)
  from public, anon;
grant execute on function public.delete_message_saved_reply(uuid)
  to authenticated;

-- Count an insert only for the owner's own reply, only when on.
create or replace function public.record_message_saved_reply_use(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'private_message_saved_replies_enabled'
               and value = 'false') then
    raise exception 'Saved replies are currently turned off';
  end if;
  if not exists (select 1 from public.message_saved_replies
                 where id = p_id and user_id = v_me) then
    raise exception 'Saved reply not found';
  end if;
  insert into public.message_saved_replies_daily (day, used)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set used = public.message_saved_replies_daily.used + 1;
  perform public.bump_lifetime_stat('message_saved_replies_used');
end;
$$;
revoke all on function public.record_message_saved_reply_use(uuid)
  from public, anon;
grant execute on function public.record_message_saved_reply_use(uuid)
  to authenticated;

create or replace function public.admin_message_saved_reply_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'savedRepliesUsers', (select count(distinct user_id)
      from public.message_saved_replies),
    'savedRepliesNow', (select count(*)
      from public.message_saved_replies),
    'savedRepliesSaved',
      public.lifetime_stat('message_saved_replies_saved'),
    'savedRepliesSavedToday', coalesce((select saved
      from public.message_saved_replies_daily where day = ist_today), 0),
    'savedRepliesUsed',
      public.lifetime_stat('message_saved_replies_used'),
    'savedRepliesUsedToday', coalesce((select used
      from public.message_saved_replies_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_message_saved_reply_stats()
  from public, anon;
grant execute on function public.admin_message_saved_reply_stats()
  to authenticated;

create or replace function public.record_dates_type_filter()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'dates_type_filter_enabled'
               and value = 'false') then
    raise exception 'Dates filter is currently turned off';
  end if;
  insert into public.dates_type_filter_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.dates_type_filter_daily.uses + 1;
  perform public.bump_lifetime_stat('dates_type_filter_uses');
end;
$$;
revoke all on function public.record_dates_type_filter() from public;
grant execute on function public.record_dates_type_filter()
  to anon, authenticated;

create or replace function public.admin_dates_type_filter_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'datesTypeFilterUses',
      public.lifetime_stat('dates_type_filter_uses'),
    'datesTypeFilterUsesToday', coalesce((select uses
      from public.dates_type_filter_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_dates_type_filter_stats()
  from public, anon;
grant execute on function public.admin_dates_type_filter_stats()
  to authenticated;

notify pgrst, 'reload schema';
