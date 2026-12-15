-- Add an Admin Control Centre visibility switch for the Other section.
-- Run this after the community chat visibility migration.

alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;

alter table public.site_section_visibility
  add constraint site_section_visibility_section_key_check
  check (section_key in (
    'laundry', 'mess', 'bus', 'curriculum', 'placements', 'campus-map',
    'clubs', 'surveys', 'eateries', 'study', 'study-board', 'countdowns',
    'ai-chat', 'community-chat', 'auth', 'speed-test', 'other'
  ));

insert into public.site_section_visibility (section_key, is_public)
values ('other', true)
on conflict (section_key) do nothing;

notify pgrst, 'reload schema';
