-- Remove LeetCode entirely (v972): no users deleted.
do $$
declare r record; d text;
begin
  for r in select p.oid, p.proname from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and pg_get_functiondef(p.oid) ilike '%leetcode%'
      and p.proname <> 'coding_leaderboard_profiles'
  loop
    d := pg_get_functiondef(r.oid);
    d := regexp_replace(d, ',\s*''leetcode'',\s*nullif\(trim\(c\.leetcode_username\), ''''\)', '', 'g');
    d := regexp_replace(d, '''leetcodeUsername'',\s*coalesce\(c\.leetcode_username, ''''\),\s*', '', 'g');
    d := regexp_replace(d, '\s*or nullif\(btrim\(coalesce\(\s*c\.leetcode_username, ''''\)\), ''''\)\s*is not null', '', 'g');
    d := regexp_replace(d, 'when ''leetcode'' then ''LeetCode''\s*', '', 'g');
    d := replace(d, '''LeetCode'', ', '');
    d := replace(d, ', ''LeetCode''', '');
    d := replace(d, '''leetcode'', ', '');
    d := replace(d, ', ''leetcode''', '');
    execute d;
  end loop;
end $$;

drop function if exists public.coding_leaderboard_profiles();
create function public.coding_leaderboard_profiles()
 returns table(user_id uuid, display_name text, username text, codeforces_handle text)
 language sql stable security definer set search_path to ''
as $function$
  select cp.user_id,
    coalesce(nullif(trim(up.display_name), ''), nullif(up.username, ''), 'Student')::text,
    up.username::text, cp.codeforces_handle::text
  from public.coding_profiles cp
  join public.user_profiles up on up.id = cp.user_id
  where coalesce(up.is_active, true)
    and nullif(trim(cp.codeforces_handle), '') is not null
  order by lower(coalesce(nullif(trim(up.display_name), ''), up.username, 'Student'));
$function$;
grant execute on function public.coding_leaderboard_profiles() to anon, authenticated;

do $$
declare r record; d text;
begin
  for r in select conrelid::regclass::text as tbl, conname,
      pg_get_constraintdef(oid) as def
    from pg_constraint where pg_get_constraintdef(oid) ilike '%leetcode%'
  loop
    execute format('delete from %s where platform ilike ''leetcode''', r.tbl);
    d := replace(r.def, '''LeetCode''::text, ', '');
    d := replace(d, ', ''LeetCode''::text', '');
    d := replace(d, '''leetcode''::text, ', '');
    d := replace(d, ', ''leetcode''::text', '');
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I %s', r.tbl, r.conname, d);
  end loop;
end $$;

alter table public.coding_profiles drop column if exists leetcode_username;
delete from public.site_settings where key ilike '%leetcode%' or value ilike '%leetcode%';
