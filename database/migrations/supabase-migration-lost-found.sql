-- Lost & Found submissions with admin approval.
create table if not exists public.lost_found_items (
  id uuid primary key default gen_random_uuid(),
  item_type text not null check (item_type in ('lost', 'found')),
  title text not null check (char_length(title) between 1 and 90),
  description text not null check (char_length(description) between 1 and 1200),
  contact text not null check (char_length(contact) between 1 and 120),
  photo_url text check (photo_url is null or photo_url like 'https://xlepegdbvdrtyvjzhgxm.supabase.co/storage/v1/object/public/lost-found-photos/%'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

alter table public.lost_found_items enable row level security;
grant select, insert, update on public.lost_found_items to anon, authenticated;

insert into public.site_section_visibility (section_key, is_public)
values ('lost-found', true)
on conflict (section_key) do nothing;

drop policy if exists "Anyone can view approved lost found posts" on public.lost_found_items;
create policy "Anyone can view approved lost found posts" on public.lost_found_items
  for select to anon, authenticated using (status = 'approved');

drop policy if exists "Anyone can submit pending lost found posts" on public.lost_found_items;
create policy "Anyone can submit pending lost found posts" on public.lost_found_items
  for insert to anon, authenticated with check (status = 'pending' and reviewed_at is null);

drop policy if exists "Admins manage lost found posts" on public.lost_found_items;
create policy "Admins manage lost found posts" on public.lost_found_items
  for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lost-found-photos', 'lost-found-photos', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "Anyone can upload lost found photos" on storage.objects;
create policy "Anyone can upload lost found photos" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'lost-found-photos');

drop policy if exists "Anyone can view lost found photos" on storage.objects;
create policy "Anyone can view lost found photos" on storage.objects
  for select to anon, authenticated using (bucket_id = 'lost-found-photos');

drop policy if exists "Admins delete lost found photos" on storage.objects;
create policy "Admins delete lost found photos" on storage.objects
  for delete to authenticated using (bucket_id = 'lost-found-photos' and (select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
