# Regenerating the baseline (run yourself, production)

Current baseline has no grant/revoke statements and lacks storage buckets/
policies, cron jobs, realtime publication settings and seed rows. Do not use
it alone for a fresh install.

Regenerate with permissions (Supabase CLI, linked project):
  supabase db dump --linked --schema public,storage --data-only=false -f /tmp/schema.sql
  pg_dump "$DATABASE_URL" --schema-only --no-owner --schema=public --schema=storage -f /tmp/schema-acl.sql
pg_dump includes ACLs (grant/revoke); supabase db dump may not. Diff both,
keep ACL statements, then replace the baseline in a reviewed commit.

Add by hand after regenerating:
- storage.buckets rows + storage.objects policies
- cron.job schedules (select * from cron.job; recreate with cron.schedule)
- realtime: alter publication supabase_realtime add table ...;
- seed rows: site_settings defaults and reference data
- extensions and auth settings (not in public schema dump)

Check anon-executable SECURITY DEFINER functions:
  select p.oid::regprocedure from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.prosecdef
    and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('anon', p.oid, 'execute');
