-- Codeforces problem browser on Coding: Admin toggle + open counts.
create table if not exists public.coding_problems_daily (
  day date primary key,
  uses bigint not null default 0 check (uses >= 0)
);
alter table public.coding_problems_daily enable row level security;
revoke all on public.coding_problems_daily from public, anon, authenticated;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('coding_problems_opens', 0)
on conflict (stat_key) do nothing;

insert into public.site_settings (key, value) values
  ('coding_problems_enabled', 'true')
on conflict (key) do nothing;

create or replace function public.record_coding_problems()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.site_settings
             where key = 'coding_problems_enabled'
               and value = 'false') then
    raise exception 'Codeforces problems is currently turned off';
  end if;
  insert into public.coding_problems_daily (day, uses)
  values ((now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (day) do update
    set uses = public.coding_problems_daily.uses + 1;
  perform public.bump_lifetime_stat('coding_problems_opens');
end;
$$;
revoke all on function public.record_coding_problems() from public;
grant execute on function public.record_coding_problems()
  to anon, authenticated;

create or replace function public.admin_coding_problems_stats()
returns jsonb language plpgsql security definer
set search_path = public as $$
declare ist_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required'; end if;
  return jsonb_build_object(
    'problemsTotal', public.lifetime_stat('coding_problems_opens'),
    'problemsToday', coalesce((select uses
      from public.coding_problems_daily where day = ist_today), 0));
end; $$;
revoke all on function public.admin_coding_problems_stats()
  from public, anon;
grant execute on function public.admin_coding_problems_stats()
  to authenticated;

notify pgrst, 'reload schema';
