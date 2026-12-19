-- Cleanup after dropping unused tables (user_access_logs, study_sessions).
-- Removes the orphaned RPCs that referenced them. Safe to run once;
-- the site no longer calls any of these.
drop function if exists public.admin_list_access_logs(integer);
drop function if exists public.log_user_access(text, text);
drop function if exists public.log_study_minutes(integer, text);
drop function if exists public.get_study_pulse();
