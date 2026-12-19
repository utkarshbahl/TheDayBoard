-- Split & Spend shared expenses: an expense split with linked
-- @username friends is stored once and visible to every participant,
-- so it appears on all of their accounts. Solo / name-only expenses
-- stay in the per-user blob (supabase-migration-split-spend.sql).
create table if not exists public.split_shared_expenses (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  amount numeric(12, 2) not null check (amount > 0),
  category text not null default 'Other',
  expense_date date not null default current_date,
  paid_by uuid not null,
  -- [{id, name, username, avatar_url}] for linked participants,
  -- {id: null, name} for name-only people in the split.
  people jsonb not null default '[]'::jsonb,
  participant_ids uuid[] not null default '{}',
  group_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.split_shared_settlements (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id) on delete cascade,
  from_user uuid not null,
  to_user uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  created_at timestamptz not null default now()
);

alter table public.split_shared_expenses enable row level security;
alter table public.split_shared_settlements enable row level security;

drop policy if exists "Participants view shared split expenses" on public.split_shared_expenses;
create policy "Participants view shared split expenses"
  on public.split_shared_expenses for select to authenticated
  using (auth.uid() = created_by or auth.uid() = paid_by or auth.uid() = any (participant_ids));

drop policy if exists "Users create shared split expenses" on public.split_shared_expenses;
create policy "Users create shared split expenses"
  on public.split_shared_expenses for insert to authenticated
  with check (auth.uid() = created_by);

drop policy if exists "Creators delete shared split expenses" on public.split_shared_expenses;
create policy "Creators delete shared split expenses"
  on public.split_shared_expenses for delete to authenticated
  using (auth.uid() = created_by);

drop policy if exists "Parties view shared split settlements" on public.split_shared_settlements;
create policy "Parties view shared split settlements"
  on public.split_shared_settlements for select to authenticated
  using (auth.uid() = from_user or auth.uid() = to_user);

drop policy if exists "Users create shared split settlements" on public.split_shared_settlements;
create policy "Users create shared split settlements"
  on public.split_shared_settlements for insert to authenticated
  with check (auth.uid() = created_by and (auth.uid() = from_user or auth.uid() = to_user));

grant select, insert, delete on public.split_shared_expenses to authenticated;
grant select, insert on public.split_shared_settlements to authenticated;

-- Live updates when the other person adds something (optional; the
-- page also reloads shared data on focus).
do $$
begin
  alter publication supabase_realtime add table public.split_shared_expenses;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.split_shared_settlements;
exception when duplicate_object then null;
end $$;
