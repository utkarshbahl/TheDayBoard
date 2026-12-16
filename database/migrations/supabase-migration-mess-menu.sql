-- Run this once after supabase-migration-site-identity.sql.
-- Adds a JSON settings row for admin-managed meal times and weekly menu content.
insert into public.site_settings (key, value)
values ('mess_menu_data', '')
on conflict (key) do nothing;
