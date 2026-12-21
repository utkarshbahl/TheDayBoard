insert into public.site_settings (key, value) values
  ('background_light', '#f2ead8'),
  ('background_dark', '#17181a')
on conflict (key) do nothing;
