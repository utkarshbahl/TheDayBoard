-- Remove stale Instagram Analyzer rows (feature deleted from code).
delete from public.site_section_visibility where section_key = 'instagram-analyzer';
delete from public.site_settings where key = 'instagram_analyzer_enabled';
