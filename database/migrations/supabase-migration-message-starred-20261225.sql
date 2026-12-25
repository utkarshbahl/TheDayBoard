-- Starred messages (v390): each person stars messages for themselves
-- only. Own-only RLS throughout; the other participant never sees
-- your stars. Adding respects the Admin switch; removing your own
-- star always stays possible. Lifetime total is never decremented.

insert into public.site_settings (key, value) values
  ('private_message_starred_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.direct_message_stars (
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id bigint not null references public.direct_messages(id) on delete cascade,
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, message_id)
);

create index if not exists direct_message_stars_user_idx
  on public.direct_message_stars (user_id, created_at desc);
create index if not exists direct_message_stars_message_idx
  on public.direct_message_stars (message_id);

alter table public.direct_message_stars enable row level security;

revoke all on public.direct_message_stars from public, anon;
grant select, insert, delete on public.direct_message_stars to authenticated;

drop policy if exists "Users read own starred messages" on public.direct_message_stars;
create policy "Users read own starred messages"
  on public.direct_message_stars for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users star messages" on public.direct_message_stars;
create policy "Users star messages"
  on public.direct_message_stars for insert to authenticated
  with check (
    user_id = auth.uid()
    and not exists (select 1 from public.site_settings s
      where s.key = 'private_message_starred_enabled' and s.value = 'false')
    and exists (
      select 1 from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_stars.message_id
        and m.conversation_id = direct_message_stars.conversation_id
        and m.deleted_at is null
        and public.can_access_direct_conversation(c.user_one, c.user_two)
    )
  );

drop policy if exists "Users unstar own messages" on public.direct_message_stars;
create policy "Users unstar own messages"
  on public.direct_message_stars for delete to authenticated
  using (user_id = auth.uid());

-- One row per IST day a message was starred. No user ids, no text.
create table if not exists public.message_starred_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);

alter table public.message_starred_daily enable row level security;
-- No policies: direct access denied; the trigger/RPC below are the only route.

create or replace function public.count_direct_message_star()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.message_starred_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.message_starred_daily.uses + 1;
  perform public.bump_lifetime_stat('message_stars');
  return new;
end;
$$;

drop trigger if exists direct_message_stars_count on public.direct_message_stars;
create trigger direct_message_stars_count
  after insert on public.direct_message_stars
  for each row execute function public.count_direct_message_star();

-- Soft-deleting a message clears its stars straight away, so the
-- starred list never points at a deleted message.
create or replace function public.clear_message_stars()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.direct_message_stars where message_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists direct_messages_clear_stars on public.direct_messages;
create trigger direct_messages_clear_stars
  after update of deleted_at on public.direct_messages
  for each row execute function public.clear_message_stars();

create or replace function public.admin_message_starred_stats()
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
    'starredTotal', public.lifetime_stat('message_stars'),
    'starredToday', coalesce(
      (select uses from public.message_starred_daily where day = ist_today), 0),
    'starredNow', (select count(*) from public.direct_message_stars),
    'starredUsers', (select count(distinct user_id) from public.direct_message_stars)
  );
end;
$$;

revoke all on function public.admin_message_starred_stats() from public, anon;
grant execute on function public.admin_message_starred_stats() to authenticated;

notify pgrst, 'reload schema';
