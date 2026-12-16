-- Run in the Supabase SQL Editor to make Placements controllable from Admin.

alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;

insert into public.site_section_visibility (section_key, is_public)
values ('placements', true)
on conflict (section_key) do nothing;

alter table public.site_page_views
  drop constraint if exists site_page_views_page_path_check;
