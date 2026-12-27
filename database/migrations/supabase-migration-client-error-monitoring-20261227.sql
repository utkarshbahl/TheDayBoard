-- Client error monitoring (v829): uncaught page errors reported to
-- Admin > System Health. Message/page/source only, no user content.
-- Rows are operational detail: pruned after 90 days on insert.

create table if not exists public.client_error_events (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('error', 'rejection')),
  message text not null,
  page_path text not null,
  source text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists client_error_events_created_idx
  on public.client_error_events (created_at desc);

alter table public.client_error_events enable row level security;
-- No direct policies: writes/reads go through the RPCs below only.

create or replace function public.record_client_error(
  p_kind text, p_message text, p_page text, p_source text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_kind not in ('error', 'rejection') then return; end if;
  if coalesce(trim(p_message), '') = '' then return; end if;
  insert into public.client_error_events (kind, message, page_path, source)
  values (
    p_kind,
    left(trim(p_message), 500),
    left(coalesce(nullif(trim(p_page), ''), '/'), 200),
    left(coalesce(p_source, ''), 300)
  );
  -- Operational detail only; keep 90 days.
  delete from public.client_error_events
  where created_at < now() - interval '90 days';
end;
$$;

grant execute on function public.record_client_error(text, text, text, text)
  to anon, authenticated;

create or replace function public.admin_client_errors(
  p_limit int default 25, p_offset int default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Admin access required';
  end if;
  select jsonb_build_object(
    'total', (select count(*) from public.client_error_events),
    'today', (select count(*) from public.client_error_events
              where created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata')
                                  at time zone 'Asia/Kolkata'),
    'week', (select count(*) from public.client_error_events
             where created_at >= now() - interval '7 days'),
    'rows', coalesce((
      select jsonb_agg(row_to_json(e) order by e.created_at desc)
      from (
        select id, kind, message, page_path, source, created_at
        from public.client_error_events
        order by created_at desc
        limit greatest(1, least(coalesce(p_limit, 25), 200))
        offset greatest(0, coalesce(p_offset, 0))
      ) e
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

grant execute on function public.admin_client_errors(int, int) to authenticated;
