-- Games Corner: admin visibility toggle in Pages & Notices (public by default).
insert into public.site_section_visibility (section_key, is_public)
values ('games', true) on conflict (section_key) do nothing;
