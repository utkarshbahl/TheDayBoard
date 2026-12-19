-- Run this once after supabase-migration-site-identity.sql.
-- Adds a JSON settings row for the admin-managed bus schedule,
-- mirroring mess_menu_data.
insert into public.site_settings (key, value)
values ('bus_schedule_data', '')
on conflict (key) do nothing;
