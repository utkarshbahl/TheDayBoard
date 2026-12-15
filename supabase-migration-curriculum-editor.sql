-- Run once in the Supabase SQL Editor. The public site reads this setting;
-- existing site_settings policies restrict writes to authenticated admins.
insert into public.site_settings (key, value)
values ('curriculum_data', '{}')
on conflict (key) do nothing;
