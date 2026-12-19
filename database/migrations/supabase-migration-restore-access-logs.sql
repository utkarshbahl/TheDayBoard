-- Restore Access Logs: recreates user_access_logs + RPCs after table drop.
-- Run once in Supabase SQL Editor. Site shows a graceful empty state until then.

-- 6. Website Fetch / Auto-Sign-In Access Logs
create table if not exists public.user_access_logs (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  page_path text not null,
  session_id text,
  created_at timestamptz not null default now()
);

create index if not exists user_access_logs_created_idx
  on public.user_access_logs (created_at desc);

create index if not exists user_access_logs_user_created_idx
  on public.user_access_logs (user_id, created_at desc);

alter table public.user_access_logs enable row level security;

create or replace function public.log_user_access(
  p_page_path text,
  p_session_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    return;
  end if;

  insert into public.user_access_logs (user_id, page_path, session_id)
  values (
    uid,
    left(coalesce(nullif(trim(p_page_path), ''), '/'), 120),
    left(nullif(trim(coalesce(p_session_id, '')), ''), 64)
  );
end;
$$;

revoke all on function public.log_user_access(text, text) from public;
grant execute on function public.log_user_access(text, text) to authenticated;

create or replace function public.admin_list_access_logs(p_limit integer default 200)
returns table (
  id bigint,
  user_id uuid,
  email text,
  display_name text,
  username text,
  avatar_url text,
  page_path text,
  session_id text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;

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
    l.created_at
  from public.user_access_logs as l
  join auth.users as u
    on u.id = l.user_id
  left join public.user_profiles as p
    on p.id = l.user_id
  order by l.created_at desc
  limit greatest(1, least(coalesce(p_limit, 200), 500));
end;
$$;

revoke all on function public.admin_list_access_logs(integer) from public;
grant execute on function public.admin_list_access_logs(integer) to authenticated;
