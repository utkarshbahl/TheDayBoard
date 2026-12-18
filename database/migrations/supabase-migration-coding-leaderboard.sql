-- Student-managed competitive programming handles for the campus leaderboard.
alter table public.user_profiles
  add column if not exists is_discoverable boolean not null default true;

create table if not exists public.coding_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  codeforces_handle text,
  leetcode_username text,
  updated_at timestamptz not null default now()
);

alter table public.coding_profiles enable row level security;
drop policy if exists "Users manage their own coding profiles" on public.coding_profiles;
create policy "Users manage their own coding profiles"
on public.coding_profiles for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.coding_profiles to authenticated;

create or replace function public.coding_leaderboard_profiles()
returns table (user_id uuid, display_name text, username text, codeforces_handle text, leetcode_username text)
language sql stable security definer set search_path = ''
as $$
  select cp.user_id,
    coalesce(nullif(trim(up.display_name), ''), nullif(up.username, ''), 'Student')::text,
    up.username::text, cp.codeforces_handle::text, cp.leetcode_username::text
  from public.coding_profiles cp
  join public.user_profiles up on up.id = cp.user_id
  where coalesce(up.is_discoverable, true) and coalesce(up.is_active, true)
    and (nullif(trim(cp.codeforces_handle), '') is not null or nullif(trim(cp.leetcode_username), '') is not null)
  order by lower(coalesce(nullif(trim(up.display_name), ''), up.username, 'Student'));
$$;
revoke all on function public.coding_leaderboard_profiles() from public;
grant execute on function public.coding_leaderboard_profiles() to anon, authenticated;
notify pgrst, 'reload schema';
