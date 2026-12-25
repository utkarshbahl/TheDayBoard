-- Clubs interest counts are Admin-only (v393). The public
-- club_interest_counts() RPC is replaced by club_my_interests(),
-- which returns only the signed-in caller's own marked club slugs
-- and no counts at all. Anon cannot call it. Aggregate counts stay
-- available to admins via admin_clubs_interest_stats() only.
-- Own-row RLS on club_interests is unchanged.

create or replace function public.club_my_interests()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  return jsonb_build_object(
    'mine', coalesce((
      select jsonb_agg(club_slug)
      from public.club_interests
      where user_id = (select auth.uid())), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.club_my_interests() from public, anon;
grant execute on function public.club_my_interests()
  to authenticated;

-- Remove the public counts endpoint entirely so no client (signed
-- in or out) can fetch per-club interested totals.
drop function if exists public.club_interest_counts();

-- Re-assert: aggregate interest counts are admin-only.
revoke all on function public.admin_clubs_interest_stats()
  from public, anon;
grant execute on function public.admin_clubs_interest_stats()
  to authenticated;

-- Defence in depth: anon gets no direct table access either
-- (own-row RLS already returns nothing to anon).
revoke all on table public.club_interests from anon;

notify pgrst, 'reload schema';
