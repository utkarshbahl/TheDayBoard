-- Seed Admin feature-control settings (Admin > Features). All default
-- to enabled; the client pages enforce them live.
insert into public.site_settings (key, value) values
  ('split_enabled', 'true'),
  ('split_shared_enabled', 'true'),
  ('split_upi_enabled', 'true'),
  ('lost_found_submissions_enabled', 'true'),
  ('surveys_responses_enabled', 'true'),
  ('home_dashboard_enabled', 'true')
on conflict (key) do nothing;

-- Visibility rows for sections that gained Admin panels.
insert into public.site_section_visibility (section_key, is_public) values
  ('split', true),
  ('clubs', true),
  ('eateries', true),
  ('placements', true),
  ('campus-map', true),
  ('coding-leaderboard', true),
  ('instagram-analyzer', true)
on conflict (section_key) do nothing;
