-- Lost & Found photo gallery (v421 BIG) + Split settle history
-- (v421 SMALL). A listing keeps its first photo in
-- lost_found_items.photo_url; extra photos (up to 5 total per
-- listing) live in lost_found_item_photos in the same public
-- lost-found-photos bucket. Extra photos are readable only while
-- the listing is approved (or by its owner / an admin while it is
-- pending), and are written only through the RPCs below: the
-- submitter while the listing is pending, the owner (or admin)
-- once approved. Settle history shows each person only their own
-- settlements (already loaded for balances); the record RPC bumps
-- counters only, never who settled with whom.

insert into public.site_settings (key, value) values
  ('lost_found_photos_enabled', 'true'),
  ('split_settle_history_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.lost_found_item_photos (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.lost_found_items(id)
    on delete cascade,
  photo_url text not null check (photo_url like
    'https://xlepegdbvdrtyvjzhgxm.supabase.co/storage/v1/object/public/lost-found-photos/%'),
  position int not null default 0 check (position >= 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists lost_found_item_photos_item_idx
  on public.lost_found_item_photos (item_id, position, created_at);
alter table public.lost_found_item_photos enable row level security;
revoke all on public.lost_found_item_photos
  from public, anon, authenticated;
grant select on public.lost_found_item_photos to anon, authenticated;
drop policy if exists "Gallery photos follow listing visibility"
  on public.lost_found_item_photos;
create policy "Gallery photos follow listing visibility"
  on public.lost_found_item_photos for select to anon, authenticated
  using (exists (
    select 1 from public.lost_found_items i
    where i.id = item_id
      and (i.status = 'approved'
        or i.owner_id = (select auth.uid())
        or (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')));

create table if not exists public.lost_found_photos_daily (
  day date primary key,
  added bigint not null default 0 check (added >= 0)
);
alter table public.lost_found_photos_daily enable row level security;
revoke all on public.lost_found_photos_daily
  from public, anon, authenticated;

create table if not exists public.split_settle_history_daily (
  day date primary key,
  views bigint not null default 0 check (views >= 0)
);
alter table public.split_settle_history_daily enable row level security;
revoke all on public.split_settle_history_daily
  from public, anon, authenticated;

create or replace function public.add_lost_found_item_photos(
  p_item_id uuid, p_photo_urls text[])
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_admin boolean :=
    (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin';
  v_item public.lost_found_items%rowtype;
  v_existing int;
  v_url text;
  v_pos int;
begin
  if exists (select 1 from public.site_settings
             where key = 'lost_found_photos_enabled'
               and value = 'false') then
    raise exception 'Extra listing photos are currently turned off';
  end if;
  if p_photo_urls is null or coalesce(array_length(p_photo_urls, 1), 0) = 0
     or array_length(p_photo_urls, 1) > 4 then
    raise exception 'Add between one and four extra photos';
  end if;
  select * into v_item from public.lost_found_items where id = p_item_id;
  if not found or v_item.status not in ('pending', 'approved') then
    raise exception 'Listing not found';
  end if;
  if v_item.status = 'approved' then
    if not v_admin and (v_me is null or v_item.owner_id is distinct from v_me) then
      raise exception 'Only the listing owner can add photos';
    end if;
  elsif not v_admin and v_item.owner_id is not null
        and v_item.owner_id is distinct from v_me then
    raise exception 'Only the listing owner can add photos';
  end if;
  select count(*) into v_existing from public.lost_found_item_photos
   where item_id = p_item_id;
  if v_existing + (case when v_item.photo_url is null then 0 else 1 end)
       + array_length(p_photo_urls, 1) > 5 then
    raise exception 'A listing can have up to five photos';
  end if;
  v_pos := v_existing;
  foreach v_url in array p_photo_urls loop
    if v_url is null or v_url !~
       '^https://xlepegdbvdrtyvjzhgxm\.supabase\.co/storage/v1/object/public/lost-found-photos/[A-Za-z0-9._-]+\.(jpg|png|webp)$' then
      raise exception 'That photo could not be added';
    end if;
    v_pos := v_pos + 1;
    insert into public.lost_found_item_photos
      (item_id, photo_url, position, created_by)
    values (p_item_id, v_url, v_pos, v_me);
  end loop;
  insert into public.lost_found_photos_daily (day, added)
  values ((now() at time zone 'Asia/Kolkata')::date,
          array_length(p_photo_urls, 1))
  on conflict (day) do update
    set added = public.lost_found_photos_daily.added
      + array_length(p_photo_urls, 1);
  perform public.bump_lifetime_stat('lost_found_photos_added',
    array_length(p_photo_urls, 1)::bigint);
  return jsonb_build_object('added', array_length(p_photo_urls, 1));
end;
$$;
revoke all on function public.add_lost_found_item_photos(uuid, text[])
  from public;
grant execute on function public.add_lost_found_item_photos(uuid, text[])
  to anon, authenticated;

-- Removing an extra photo always works for the owner/admin, even
-- if the gallery toggle is off. Returns the storage path so the
-- client can clean the file up best-effort.
create or replace function public.delete_lost_found_item_photo(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = public as $$
declare
  v_me uuid := (select auth.uid());
  v_admin boolean :=
    (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin';
  v_url text;
begin
  if v_me is null then raise exception 'Sign in required'; end if;
  delete from public.lost_found_item_photos p
   using public.lost_found_items i
   where p.id = p_id and i.id = p.item_id
     and (v_admin or i.owner_id = v_me)
  returning p.photo_url into v_url;
  if v_url is null then
    raise exception 'Photo not found';
  end if;
  return jsonb_build_object(
    'path', split_part(v_url, '/lost-found-photos/', 2));
end;
$$;
revoke all on function public.delete_lost_found_item_photo(uuid)
  from public, anon;
grant execute on function public.delete_lost_found_item_photo(uuid)
  to authenticated;

create or replace function public.admin_lost_found_photo_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundPhotosAdded',
      public.lifetime_stat('lost_found_photos_added'),
    'lostFoundPhotosAddedToday', coalesce((select added
      from public.lost_found_photos_daily where day = ist_today), 0),
    'lostFoundPhotosNow',
      (select count(*) from public.lost_found_item_photos),
    'lostFoundListingsWithGallery',
      (select count(distinct item_id)
         from public.lost_found_item_photos));
end;
$$;
revoke all on function public.admin_lost_found_photo_stats()
  from public, anon;
grant execute on function public.admin_lost_found_photo_stats()
  to authenticated;

create or replace function public.record_split_settle_history_view()
returns void language plpgsql security definer
set search_path = public as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'split_settle_history_enabled'
               and value = 'false') then
    raise exception 'Settle history is currently turned off';
  end if;
  insert into public.split_settle_history_daily (day, views)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set views = public.split_settle_history_daily.views + 1;
  perform public.bump_lifetime_stat('split_settle_history_views');
end;
$$;
revoke all on function public.record_split_settle_history_view()
  from public;
grant execute on function public.record_split_settle_history_view()
  to anon, authenticated;

create or replace function public.admin_split_settle_history_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitSettleHistoryViews',
      public.lifetime_stat('split_settle_history_views'),
    'splitSettleHistoryViewsToday', coalesce((select views
      from public.split_settle_history_daily where day = ist_today), 0),
    'splitSettlementsTotal',
      (select count(*) from public.split_shared_settlements)
      + (select count(*) from public.split_group_settlements),
    'splitSettlementsToday',
      (select count(*) from public.split_shared_settlements
        where (created_at at time zone 'Asia/Kolkata')::date = ist_today)
      + (select count(*) from public.split_group_settlements
        where (created_at at time zone 'Asia/Kolkata')::date = ist_today));
end;
$$;
revoke all on function public.admin_split_settle_history_stats()
  from public, anon;
grant execute on function public.admin_split_settle_history_stats()
  to authenticated;

notify pgrst, 'reload schema';
