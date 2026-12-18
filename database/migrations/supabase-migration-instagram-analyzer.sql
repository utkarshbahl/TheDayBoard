-- Add an independent visibility control for the Instagram analyzer.
alter table public.site_section_visibility
  drop constraint if exists site_section_visibility_section_key_check;

insert into public.site_section_visibility (section_key, is_public)
values ('instagram-analyzer', true)
on conflict (section_key) do nothing;

notify pgrst, 'reload schema';
