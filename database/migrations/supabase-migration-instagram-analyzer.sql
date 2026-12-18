-- Enable the optional local-only Instagram export analyzer by default.
insert into public.site_settings (key, value)
values ('instagram_analyzer_enabled', 'true')
on conflict (key) do nothing;
