-- Seed the Privacy & Terms visibility setting so the Admin toggle always
-- has a row to update (default: shown). Existing value is kept.
insert into public.site_settings (key, value)
values ('privacy_terms_visible', 'true')
on conflict (key) do nothing;
