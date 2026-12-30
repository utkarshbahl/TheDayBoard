-- Remove People tab/search only. No user/profile data deleted.
drop function if exists public.lookup_profile_by_username(text);
