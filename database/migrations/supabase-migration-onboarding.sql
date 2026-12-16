-- Run this in the Supabase SQL Editor after creating public.site_settings.
-- Controls whether first-time users see the interactive website and profile tour.

insert into public.site_settings (key, value)
values ('onboarding_tutorial_enabled', 'true')
on conflict (key) do nothing;
