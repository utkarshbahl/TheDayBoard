-- Internal SECURITY DEFINER helpers: only other definer functions call them
-- (no JS/RPC caller in repo, verified 2026-12-31). Revoke direct execute.
revoke execute on function public.game_bracket_advance(uuid,integer,integer,uuid) from public, anon, authenticated;
revoke execute on function public.laundry_slot_promote(date,text) from public, anon, authenticated;
revoke execute on function public.mess_meal_token_promote(text,date,text) from public, anon, authenticated;
revoke execute on function public.academics_study_room_promote(text,date,text) from public, anon, authenticated;
revoke execute on function public.coding_practice_plan_generate(uuid,text[],integer,integer,integer,integer,integer,integer) from public, anon, authenticated;
