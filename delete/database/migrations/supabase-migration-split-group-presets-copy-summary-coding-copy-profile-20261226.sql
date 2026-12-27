-- Split group preset templates + copy group summary (v474 BIG)
-- and Coding copy profile summary (v474 SMALL). Presets only
-- fill the group template form on the device; both copies are
-- clipboard-only on the device. Only counts are recorded --
-- never the group, members, amounts, who was copied, or any
-- copied text. Lifetime counters only ever grow.

insert into public.site_settings (key, value) values
  ('split_group_preset_templates_enabled', 'true'),
  ('split_group_copy_summary_enabled', 'true'),
  ('coding_copy_profile_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total) values
  ('split_group_preset_uses', 0),
  ('split_group_summary_copies', 0),
  ('coding_profile_copies', 0)
on conflict (stat_key) do nothing;

-- Count-only: a preset template was used to fill the form.
-- Off (presets or group templates) blocks counting.
create or replace function public.record_split_group_preset_use()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key in ('split_group_preset_templates_enabled',
                           'split_group_templates_enabled')
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_group_preset_uses');
  perform public.bump_daily_stat('split_group_preset_uses');
end;
$$;
revoke all on function public.record_split_group_preset_use()
  from public, anon;
grant execute on function public.record_split_group_preset_use()
  to authenticated;

create or replace function public.admin_split_group_preset_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupPresetUses',
      public.lifetime_stat('split_group_preset_uses'),
    'splitGroupPresetUsesToday',
      public.daily_stat('split_group_preset_uses'));
end;
$$;
revoke all on function public.admin_split_group_preset_stats()
  from public, anon;
grant execute on function public.admin_split_group_preset_stats()
  to authenticated;

-- Count-only: a group summary was copied. Off blocks counting.
create or replace function public.record_split_group_copy_summary()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'split_group_copy_summary_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('split_group_summary_copies');
  perform public.bump_daily_stat('split_group_summary_copies');
end;
$$;
revoke all on function public.record_split_group_copy_summary()
  from public, anon;
grant execute on function public.record_split_group_copy_summary()
  to authenticated;

create or replace function public.admin_split_group_copy_summary_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'splitGroupSummaryCopies',
      public.lifetime_stat('split_group_summary_copies'),
    'splitGroupSummaryCopiesToday',
      public.daily_stat('split_group_summary_copies'));
end;
$$;
revoke all on function public.admin_split_group_copy_summary_stats()
  from public, anon;
grant execute on function public.admin_split_group_copy_summary_stats()
  to authenticated;

-- Count-only: a coding profile summary was copied.
-- Off blocks counting.
create or replace function public.record_coding_copy_profile()
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then return; end if;
  if exists (select 1 from public.site_settings
             where key = 'coding_copy_profile_enabled'
               and value = 'false') then
    return;
  end if;
  perform public.bump_lifetime_stat('coding_profile_copies');
  perform public.bump_daily_stat('coding_profile_copies');
end;
$$;
revoke all on function public.record_coding_copy_profile()
  from public, anon;
grant execute on function public.record_coding_copy_profile()
  to authenticated;

create or replace function public.admin_coding_copy_profile_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'codingProfileCopies',
      public.lifetime_stat('coding_profile_copies'),
    'codingProfileCopiesToday',
      public.daily_stat('coding_profile_copies'));
end;
$$;
revoke all on function public.admin_coding_copy_profile_stats()
  from public, anon;
grant execute on function public.admin_coding_copy_profile_stats()
  to authenticated;
