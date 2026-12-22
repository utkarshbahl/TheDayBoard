-- Jam multi-speaker: Admin toggle + usage stats. Playback itself is
-- local to the device (WebAudio + setSinkId); only a use counter is
-- recorded. No public read/write on the stats table.
insert into public.site_settings (key, value)
values ('jam_multi_speaker_enabled', 'true')
on conflict (key) do nothing;

create table if not exists public.jam_multi_speaker_stats (
  mode text primary key check (mode in ('file', 'tab')),
  uses bigint not null default 0 check (uses >= 0),
  outputs_total bigint not null default 0 check (outputs_total >= 0),
  last_used_at timestamptz
);

alter table public.jam_multi_speaker_stats enable row level security;
-- No policies: direct access denied; RPCs below are the only route.

insert into public.jam_multi_speaker_stats (mode) values ('file'), ('tab')
on conflict (mode) do nothing;

create or replace function public.record_jam_multi_speaker_use(p_mode text, p_outputs integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in required';
  end if;
  if p_mode not in ('file', 'tab') then
    raise exception 'Invalid mode';
  end if;
  insert into public.jam_multi_speaker_stats (mode, uses, outputs_total, last_used_at)
  values (p_mode, 1, greatest(least(coalesce(p_outputs, 1), 32), 1), now())
  on conflict (mode) do update
    set uses = public.jam_multi_speaker_stats.uses + 1,
        outputs_total = public.jam_multi_speaker_stats.outputs_total
          + greatest(least(coalesce(p_outputs, 1), 32), 1),
        last_used_at = now();
end;
$$;

revoke all on function public.record_jam_multi_speaker_use(text, integer) from public, anon;
grant execute on function public.record_jam_multi_speaker_use(text, integer) to authenticated;

create or replace function public.admin_jam_multi_speaker_stats()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'uses', coalesce((select sum(uses) from public.jam_multi_speaker_stats), 0),
    'fileUses', coalesce((select uses from public.jam_multi_speaker_stats where mode = 'file'), 0),
    'tabUses', coalesce((select uses from public.jam_multi_speaker_stats where mode = 'tab'), 0),
    'outputsTotal', coalesce((select sum(outputs_total) from public.jam_multi_speaker_stats), 0)
  );
end;
$$;

revoke all on function public.admin_jam_multi_speaker_stats() from public, anon;
grant execute on function public.admin_jam_multi_speaker_stats() to authenticated;
