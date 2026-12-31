-- Audit 2026-12-31: internal SECURITY DEFINER helpers must not be callable
-- directly by visitors or signed-in users; they run only from other
-- database functions / triggers. NOT applied to production by the audit
-- batch — apply in the Supabase SQL editor after confirming no client or
-- cron caller uses them directly.
revoke execute on function public.game_bracket_advance(uuid, integer, integer, uuid) from public, anon, authenticated;
revoke execute on function public.laundry_slot_promote(date, text) from public, anon, authenticated;
revoke execute on function public.mess_meal_token_promote(text, date, text) from public, anon, authenticated;
revoke execute on function public.academics_study_room_promote(text, date, text) from public, anon, authenticated;
revoke execute on function public.coding_practice_plan_generate(uuid, text[], integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
