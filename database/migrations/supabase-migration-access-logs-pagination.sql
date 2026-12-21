-- Access Logs: paginated, server-side searchable admin listing.
-- Replaces the 200-row-only RPC so Admin can load/search/export every log.

drop function if exists public.admin_list_access_logs(integer);

create or replace function public.admin_list_access_logs(
  p_limit integer default 200,
  p_offset integer default 0,
  p_search text default null
)
returns table (
  id bigint,
  user_id uuid,
  email text,
  display_name text,
  username text,
  avatar_url text,
  page_path text,
  session_id text,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  search_pattern text;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;

  search_pattern := case
    when nullif(trim(coalesce(p_search, '')), '') is null then null
    else '%' || replace(replace(replace(trim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  return query
  select
    l.id,
    l.user_id,
    u.email::text,
    coalesce(
      nullif(trim(p.display_name), ''),
      u.raw_user_meta_data ->> 'full_name',
      u.raw_user_meta_data ->> 'name',
      u.email::text
    )::text as display_name,
    p.username::text,
    p.avatar_url::text,
    l.page_path::text,
    l.session_id::text,
    l.created_at,
    count(*) over () as total_count
  from public.user_access_logs as l
  join auth.users as u
    on u.id = l.user_id
  left join public.user_profiles as p
    on p.id = l.user_id
  where search_pattern is null
    or coalesce(p.display_name, '') ilike search_pattern escape '\'
    or coalesce(p.username, '') ilike search_pattern escape '\'
    or ('@' || coalesce(p.username, '')) ilike search_pattern escape '\'
    or coalesce(u.email, '') ilike search_pattern escape '\'
    or l.page_path ilike search_pattern escape '\'
  order by l.created_at desc, l.id desc
  limit greatest(1, least(coalesce(p_limit, 200), 500))
  offset greatest(0, coalesce(p_offset, 0));
end;
$$;

revoke all on function public.admin_list_access_logs(integer, integer, text) from public;
grant execute on function public.admin_list_access_logs(integer, integer, text) to authenticated;
