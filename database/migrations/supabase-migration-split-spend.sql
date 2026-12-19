-- Split & Spend sync: one JSON blob per user, mirroring the local-first
-- data model in scripts/split.js. The feature works without this
-- migration (device-only); running it enables cross-device sync.
create table if not exists public.split_expenses (
  owner uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.split_expenses enable row level security;

drop policy if exists "Users manage their own split data" on public.split_expenses;
create policy "Users manage their own split data"
  on public.split_expenses
  for all
  to authenticated
  using (auth.uid() = owner)
  with check (auth.uid() = owner);

grant select, insert, update, delete on public.split_expenses to authenticated;
