-- Lost & Found watch (v387).
-- A signed-in user can watch an approved listing. Resolution is the
-- existing flow: an admin deletes the post once the item is found and
-- returned, or the post stops being approved. Triggers below mark
-- watches resolved at that moment; the title snapshot keeps the notice
-- readable after the listing row is gone (item_id is set null by the
-- foreign key). Delivery is honest and in-page only: realtime update
-- while the Lost & Found page is open, plus a notice on that page on
-- return until dismissed. No push notification is sent.

insert into public.site_settings (key, value) values
  ('lost_found_watch_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.lost_found_watches (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.lost_found_items (id) on delete set null,
  user_id uuid not null,
  item_title text not null check (char_length(item_title) between 1 and 90),
  item_type text not null check (item_type in ('lost', 'found')),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists lost_found_watches_one_per_user_item
  on public.lost_found_watches (item_id, user_id)
  where item_id is not null and resolved_at is null;
create index if not exists lost_found_watches_user_idx
  on public.lost_found_watches (user_id, created_at desc);

alter table public.lost_found_watches enable row level security;
grant select, insert, delete on public.lost_found_watches to authenticated;

drop policy if exists "Users view own lost found watches" on public.lost_found_watches;
create policy "Users view own lost found watches" on public.lost_found_watches
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users watch approved lost found listings" on public.lost_found_watches;
create policy "Users watch approved lost found listings" on public.lost_found_watches
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and resolved_at is null
    and exists (select 1 from public.lost_found_items
                where id = item_id and status = 'approved')
    and not exists (select 1 from public.site_settings
                    where key = 'lost_found_watch_enabled'
                      and value = 'false')
  );

drop policy if exists "Users remove own lost found watches" on public.lost_found_watches;
create policy "Users remove own lost found watches" on public.lost_found_watches
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Count each real new watch: IST daily row + lifetime total that is
-- never decremented (unwatching/dismissing does not reduce it).
create table if not exists public.lost_found_watch_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.lost_found_watch_daily enable row level security;
-- No policies: direct access denied; the trigger/RPC below are the route.

create or replace function public.count_lost_found_watch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.lost_found_watch_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.lost_found_watch_daily.uses + 1;
  perform public.bump_lifetime_stat('lost_found_watches');
  return new;
end;
$$;
drop trigger if exists lost_found_watches_count on public.lost_found_watches;
create trigger lost_found_watches_count
  after insert on public.lost_found_watches
  for each row execute function public.count_lost_found_watch();

-- Resolution: admin delete (found & returned) or un-approval.
create or replace function public.resolve_lost_found_watches()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.lost_found_watches
     set resolved_at = now()
   where item_id = old.id and resolved_at is null;
  return old;
end;
$$;
drop trigger if exists lost_found_items_resolve_watches_delete on public.lost_found_items;
create trigger lost_found_items_resolve_watches_delete
  before delete on public.lost_found_items
  for each row execute function public.resolve_lost_found_watches();
drop trigger if exists lost_found_items_resolve_watches_update on public.lost_found_items;
create trigger lost_found_items_resolve_watches_update
  after update of status on public.lost_found_items
  for each row
  when (old.status = 'approved' and new.status <> 'approved')
  execute function public.resolve_lost_found_watches();

create or replace function public.admin_lost_found_watch_stats()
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
    'lostFoundWatchesTotal', public.lifetime_stat('lost_found_watches'),
    'lostFoundWatchesToday', coalesce(
      (select uses from public.lost_found_watch_daily where day = ist_today), 0),
    'lostFoundWatchingNow', (select count(*) from public.lost_found_watches
                             where resolved_at is null),
    'lostFoundWatchesResolved', (select count(*) from public.lost_found_watches
                                 where resolved_at is not null)
  );
end;
$$;
revoke all on function public.admin_lost_found_watch_stats()
  from public, anon;
grant execute on function public.admin_lost_found_watch_stats()
  to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime'
                       and schemaname = 'public'
                       and tablename = 'lost_found_watches') then
    alter publication supabase_realtime add table public.lost_found_watches;
  end if;
end $$;

notify pgrst, 'reload schema';
