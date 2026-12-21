-- Remove Opinions (surveys), Eateries and Campus Map completely.
-- Eateries/Map were static pages; their only DB traces are settings,
-- section-visibility rows and nav_order entries.
drop view if exists public.open_survey_index cascade;
drop function if exists public.publish_survey(text, text, boolean, text, jsonb) cascade;
drop function if exists public.set_survey_password(uuid, text) cascade;
drop function if exists public.clean_abandoned_survey_drafts() cascade;
drop function if exists public.get_survey_questions(uuid, text) cascade;
drop function if exists public.submit_survey_response(uuid, text, jsonb, text) cascade;
drop function if exists public.submit_survey_response(uuid, text, jsonb) cascade;
drop table if exists public.survey_answers cascade;
drop table if exists public.survey_responses cascade;
drop table if exists public.survey_questions cascade;
drop table if exists public.surveys cascade;
delete from public.site_settings
 where key in ('surveys_responses_enabled', 'eateries_notice',
               'background_light', 'background_dark');
delete from public.site_section_visibility
 where section_key in ('surveys', 'eateries', 'campus-map');
update public.site_settings
   set value = (
     select coalesce(string_agg(item, ','), '')
       from unnest(string_to_array(value, ',')) as item
      where item not in ('surveys.html', 'eateries.html', 'campus-map.html',
                         'surveys', 'eateries', 'campus-map',
                         '/surveys', '/eateries', '/campus-map', 'other.html')
   )
 where key = 'nav_order';
