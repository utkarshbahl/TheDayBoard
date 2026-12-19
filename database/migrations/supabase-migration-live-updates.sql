-- Live updates: put the site's data tables in the realtime
-- publication so open pages refresh themselves when Admin (or anyone)
-- changes data, without restarting the site/app. Client side:
-- scripts/live-updates.js. Laundry (Firebase) and messages/split
-- already update live.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'site_settings',
    'site_section_visibility',
    'academic_dates',
    'lost_found_items',
    'surveys',
    'survey_questions'
  ]
  loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
      and exists (
        select 1 from pg_tables
        where schemaname = 'public' and tablename = table_name
      )
      and not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      )
    then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;
