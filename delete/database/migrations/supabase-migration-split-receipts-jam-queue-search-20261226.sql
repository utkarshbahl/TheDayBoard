-- Split receipt photos (v415 BIG) + Jam queue search (v415 SMALL).
-- Receipts are private-bucket photos attached to an expense; only
-- the owner, the shared expense's participants, or the split
-- group's members can view one. Jam queue search is count-only:
-- the record RPC bumps counters, never what was searched.

insert into public.site_settings (key, value) values
  ('split_receipts_enabled', 'true'),
  ('jam_queue_search_enabled', 'true')
on conflict (key) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('split-receipts', 'split-receipts', false, 5242880,
  array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create table if not exists public.split_expense_receipts (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,
  expense_kind text not null
    check (expense_kind in ('local', 'shared', 'group')),
  expense_id text not null
    check (char_length(trim(expense_id)) between 1 and 100),
  storage_path text not null unique
    check (char_length(storage_path) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists split_expense_receipts_expense_idx
  on public.split_expense_receipts (expense_kind, expense_id);
create index if not exists split_expense_receipts_owner_idx
  on public.split_expense_receipts (owner, created_at);
alter table public.split_expense_receipts enable row level security;
revoke all on public.split_expense_receipts
  from public, anon, authenticated;

create table if not exists public.split_receipts_daily (
  day date primary key,
  attached bigint not null default 0 check (attached >= 0),
  views bigint not null default 0 check (views >= 0)
);
alter table public.split_receipts_daily enable row level security;
revoke all on public.split_receipts_daily
  from public, anon, authenticated;

create table if not exists public.jam_queue_search_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.jam_queue_search_daily enable row level security;
revoke all on public.jam_queue_search_daily
  from public, anon, authenticated;

-- Can the caller view a receipt on this expense? Local expenses are
-- owner-only; shared needs participation; group needs membership.
create or replace function public.can_view_split_receipt(
  p_owner uuid, p_kind text, p_expense_id text)
returns boolean language sql stable security definer
set search_path = public as $$
  select (select auth.uid()) is not null and (
    p_owner = (select auth.uid())
    or (p_kind = 'shared'
      and p_expense_id ~ '^[0-9a-fA-F-]{36}$'
      and exists (select 1 from public.split_shared_expenses e
        where e.id = p_expense_id::uuid
          and ((select auth.uid()) = e.created_by
            or (select auth.uid()) = e.paid_by
            or (select auth.uid()) = any (e.participant_ids))))
    or (p_kind = 'group'
      and p_expense_id ~ '^[0-9a-fA-F-]{36}$'
      and exists (select 1 from public.split_group_expenses e
        join public.split_group_members m on m.group_id = e.group_id
        where e.id = p_expense_id::uuid
          and m.user_id = (select auth.uid())))
  );
$$;
revoke all on function public.can_view_split_receipt(uuid, text, text)
  from public, anon;
grant execute on function public.can_view_split_receipt(uuid, text, text)
  to authenticated;

-- Storage RLS: upload only into your own folder while receipts are
-- on, read only receipts you may view, delete only your own files.
drop policy if exists "Split receipt owners upload" on storage.objects;
create policy "Split receipt owners upload" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'split-receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
  and not exists (select 1 from public.site_settings
    where key = 'split_receipts_enabled' and value = 'false')
  and coalesce(metadata->>'mimetype'
    = any (array['image/jpeg', 'image/png', 'image/webp']), false)
  and case
    when coalesce(metadata->>'contentLength', metadata->>'size')
      ~ '^[0-9]+$'
    then coalesce(metadata->>'contentLength', metadata->>'size')::bigint
      <= 5242880
    else false
  end
);
drop policy if exists "Split receipt viewers read" on storage.objects;
create policy "Split receipt viewers read" on storage.objects
for select to authenticated
using (
  bucket_id = 'split-receipts'
  and exists (select 1 from public.split_expense_receipts r
    where r.storage_path = name
      and public.can_view_split_receipt(
        r.owner, r.expense_kind, r.expense_id))
);
drop policy if exists "Split receipt owners delete" on storage.objects;
create policy "Split receipt owners delete" on storage.objects
for delete to authenticated
using (
  bucket_id = 'split-receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create or replace function public.attach_split_receipt(
  p_kind text, p_expense_id text, p_path text)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_row public.split_expense_receipts%rowtype;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_receipts_enabled'
               and value = 'false') then
    raise exception 'Receipt photos are currently turned off';
  end if;
  if p_kind not in ('local', 'shared', 'group')
     or char_length(trim(coalesce(p_expense_id, ''))) < 1
     or char_length(trim(p_expense_id)) > 100
     or coalesce(p_path, '') not like v_me::text || '/%'
     or p_path like '%..%' then
    raise exception 'Receipt could not be attached';
  end if;
  -- Shared/group receipts need real access to that expense; a local
  -- expense id is the owner's own device record.
  if p_kind <> 'local'
     and not public.can_view_split_receipt(
       '00000000-0000-0000-0000-000000000000'::uuid,
       p_kind, trim(p_expense_id)) then
    raise exception 'Expense not found';
  end if;
  insert into public.split_expense_receipts
    (owner, expense_kind, expense_id, storage_path)
  values (v_me, p_kind, trim(p_expense_id), p_path)
  returning * into v_row;
  insert into public.split_receipts_daily (day, attached)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set attached = public.split_receipts_daily.attached + 1;
  perform public.bump_lifetime_stat('split_receipts_attached');
  return jsonb_build_object('id', v_row.id, 'kind', v_row.expense_kind,
    'expenseId', v_row.expense_id, 'path', v_row.storage_path,
    'mine', true, 'createdAt', v_row.created_at);
end;
$$;
revoke all on function public.attach_split_receipt(text, text, text)
  from public, anon;
grant execute on function public.attach_split_receipt(text, text, text)
  to authenticated;

-- Every receipt the caller may view, all of them, oldest first.
create or replace function public.my_split_receipts()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  return jsonb_build_object('receipts', coalesce((
    select jsonb_agg(entry order by created_at)
    from (
      select r.created_at, jsonb_build_object(
        'id', r.id, 'kind', r.expense_kind,
        'expenseId', r.expense_id, 'path', r.storage_path,
        'mine', r.owner = v_me,
        'createdAt', r.created_at) as entry
      from public.split_expense_receipts r
      where public.can_view_split_receipt(
        r.owner, r.expense_kind, r.expense_id)) page),
    '[]'::jsonb));
end;
$$;
revoke all on function public.my_split_receipts() from public, anon;
grant execute on function public.my_split_receipts() to authenticated;

-- Removing your own receipt always works, even if turned off.
-- Returns the storage path so the client removes the photo too.
create or replace function public.delete_split_receipt(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_path text;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.split_expense_receipts
   where id = p_id and owner = v_me
   returning storage_path into v_path;
  return jsonb_build_object('path', v_path);
end;
$$;
revoke all on function public.delete_split_receipt(uuid)
  from public, anon;
grant execute on function public.delete_split_receipt(uuid)
  to authenticated;

create or replace function public.record_split_receipt_view(p_id uuid)
returns void language plpgsql security definer
set search_path = public as $$
declare v_row public.split_expense_receipts%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  select * into v_row from public.split_expense_receipts
   where id = p_id;
  if not found or not public.can_view_split_receipt(
       v_row.owner, v_row.expense_kind, v_row.expense_id) then
    raise exception 'Receipt not found';
  end if;
  insert into public.split_receipts_daily (day, views)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set views = public.split_receipts_daily.views + 1;
  perform public.bump_lifetime_stat('split_receipt_views');
end;
$$;
revoke all on function public.record_split_receipt_view(uuid)
  from public, anon;
grant execute on function public.record_split_receipt_view(uuid)
  to authenticated;

create or replace function public.admin_split_receipt_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitReceiptsAttached',
      public.lifetime_stat('split_receipts_attached'),
    'splitReceiptsAttachedToday', coalesce((select attached
      from public.split_receipts_daily where day = ist_today), 0),
    'splitReceiptsNow', (select count(*)
      from public.split_expense_receipts),
    'splitReceiptPeople', (select count(distinct owner)
      from public.split_expense_receipts),
    'splitReceiptViews', public.lifetime_stat('split_receipt_views'),
    'splitReceiptViewsToday', coalesce((select views
      from public.split_receipts_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_split_receipt_stats()
  from public, anon;
grant execute on function public.admin_split_receipt_stats()
  to authenticated;

create or replace function public.record_jam_queue_search()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'jam_queue_search_enabled'
               and value = 'false') then
    raise exception 'Jam queue search is currently turned off';
  end if;
  insert into public.jam_queue_search_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.jam_queue_search_daily.uses + 1;
  perform public.bump_lifetime_stat('jam_queue_searches');
end;
$$;
revoke all on function public.record_jam_queue_search() from public;
grant execute on function public.record_jam_queue_search()
  to anon, authenticated;

create or replace function public.admin_jam_queue_search_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'jamQueueSearches', public.lifetime_stat('jam_queue_searches'),
    'jamQueueSearchesToday', coalesce((select uses
      from public.jam_queue_search_daily where day = ist_today), 0));
end;
$$;
revoke all on function public.admin_jam_queue_search_stats()
  from public, anon;
grant execute on function public.admin_jam_queue_search_stats()
  to authenticated;

notify pgrst, 'reload schema';
