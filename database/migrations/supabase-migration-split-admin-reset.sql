-- Admin reset for Split & Spend + settle rule enforcement.
-- 1) Admins may delete all split data (Admin > Features > Split &
--    Spend > Reset everyone).
-- 2) Only the person who is owed (to_user) may create a shared
--    settlement, i.e. only they can mark it settled.
drop policy if exists "Admins delete all shared split expenses" on public.split_shared_expenses;
create policy "Admins delete all shared split expenses"
  on public.split_shared_expenses for delete to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins delete all shared split settlements" on public.split_shared_settlements;
create policy "Admins delete all shared split settlements"
  on public.split_shared_settlements for delete to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins delete all split data" on public.split_expenses;
create policy "Admins delete all split data"
  on public.split_expenses for delete to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

grant delete on public.split_expenses to authenticated;
grant delete on public.split_shared_settlements to authenticated;

drop policy if exists "Users create shared split settlements" on public.split_shared_settlements;
create policy "Only the person owed marks settled"
  on public.split_shared_settlements for insert to authenticated
  with check (auth.uid() = created_by and auth.uid() = to_user);
