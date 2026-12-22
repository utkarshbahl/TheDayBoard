-- Surround: embedded YouTube playback mode + stats. Idempotent.
alter table public.jam_multi_speaker_stats drop constraint if exists jam_multi_speaker_stats_mode_check;
alter table public.jam_multi_speaker_stats add constraint jam_multi_speaker_stats_mode_check
  check (mode in ('file','tab','youtube'));
insert into public.jam_multi_speaker_stats (mode, uses, outputs_total)
values ('youtube',0,0) on conflict (mode) do nothing;

create or replace function public.record_jam_multi_speaker_use(p_mode text, p_outputs integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if p_mode not in ('file','tab','youtube') then raise exception 'Bad mode'; end if;
  insert into public.jam_multi_speaker_stats (mode, uses, outputs_total, last_used_at)
  values (p_mode,1,greatest(0,least(coalesce(p_outputs,0),20)),now())
  on conflict (mode) do update
    set uses = public.jam_multi_speaker_stats.uses + 1,
        outputs_total = public.jam_multi_speaker_stats.outputs_total + greatest(0,least(coalesce(p_outputs,0),20)),
        last_used_at = now();
end; $$;
revoke all on function public.record_jam_multi_speaker_use(text,integer) from public, anon;
grant execute on function public.record_jam_multi_speaker_use(text,integer) to authenticated;

create or replace function public.admin_jam_multi_speaker_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_admin() then raise exception 'Admin only'; end if;
  select jsonb_build_object(
    'totalUses', coalesce(sum(uses),0),
    'fileUses', coalesce(sum(uses) filter (where mode='file'),0),
    'tabUses', coalesce(sum(uses) filter (where mode='tab'),0),
    'youtubeUses', coalesce(sum(uses) filter (where mode='youtube'),0),
    'outputsTotal', coalesce(sum(outputs_total),0),
    'lastUsedAt', max(last_used_at)
  ) into v from public.jam_multi_speaker_stats;
  return v;
end; $$;
revoke all on function public.admin_jam_multi_speaker_stats() from public, anon;
grant execute on function public.admin_jam_multi_speaker_stats() to authenticated;
