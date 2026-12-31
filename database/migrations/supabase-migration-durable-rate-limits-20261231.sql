-- Durable rate limits for anonymous push subscriptions + client errors.
create table if not exists public.api_rate_limits (
  bucket text not null, window_start timestamptz not null,
  count integer not null default 0, primary key (bucket, window_start));
alter table public.api_rate_limits enable row level security;
revoke all on public.api_rate_limits from public, anon, authenticated;
create or replace function public.claim_rate_limit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_start timestamptz := to_timestamp(floor(extract(epoch from now())/p_window_seconds)*p_window_seconds);
declare v_count integer;
begin
  insert into public.api_rate_limits(bucket, window_start, count) values (p_bucket, v_start, 1)
  on conflict (bucket, window_start) do update set count = public.api_rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_limit;
end $$;
revoke execute on function public.claim_rate_limit(text,integer,integer) from public, anon, authenticated;
-- Server (service role) calls claim_rate_limit('push-subscribe:'||ip_hash, ...)
-- and claim_rate_limit('client-error:'||ip_hash, ...) before accepting writes.
