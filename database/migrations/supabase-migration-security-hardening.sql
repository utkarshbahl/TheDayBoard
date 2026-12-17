-- Run this once in the Supabase SQL editor to harden admin-only database
-- functions already installed by earlier migrations.
-- A missing JWT role claim is NULL; `NULL <> 'admin'` is NULL, which does not
-- enter a PL/pgSQL IF branch. IS DISTINCT FROM rejects both NULL and non-admin.
-- This patches function bodies in place and preserves each function's return type.
do $security_patch$
declare
  function_definition text;
begin
  for function_definition in
    select pg_get_functiondef(p.oid)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.prosrc like '%<> ''admin'' then%'
  loop
    execute replace(
      function_definition,
      '<> ''admin'' then',
      'is distinct from ''admin'' then'
    );
  end loop;
end;
$security_patch$;

notify pgrst, 'reload schema';
