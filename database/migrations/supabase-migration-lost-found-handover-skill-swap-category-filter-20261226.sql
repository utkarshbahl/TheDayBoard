-- Lost & Found claim handover (v577 BIG) + People skill
-- swap category filter (v577 SMALL). Handover deepens the
-- existing claim flow: after the owner accepts a claim
-- (status 'accepted'), either party proposes a meeting
-- place and time, the other accepts or counter-proposes,
-- the owner marks it handed over, the claimant confirms
-- received and only then the claim and listing resolve
-- through the existing resolved path. Either party can
-- cancel with a reason; the claimant can note it was not
-- received. Participant-only RLS, RPC writes, plain text,
-- no reminders, no ratings, no public counts. Category
-- filter: only a count of filter uses is recorded, never
-- which category. Lifetime counters only grow. Bounds
-- mirror LOST_FOUND.claims.handover and
-- PEOPLE.skillSwap.categoryFilter.

insert into public.site_settings (key, value) values
  ('lost_found_handover_enabled', 'true'),
  ('people_skill_swap_category_filter_enabled', 'true')
on conflict (key) do nothing;

insert into public.lifetime_stat_counters (stat_key, total)
values
  ('lost_found_handover_proposals', 0),
  ('lost_found_handover_agreed', 0),
  ('lost_found_handover_handed_over', 0),
  ('lost_found_handover_confirmed', 0),
  ('lost_found_handover_cancelled', 0),
  ('lost_found_handover_disputed', 0),
  ('people_skill_swap_category_filter_uses', 0)
on conflict (stat_key) do nothing;

create table if not exists public.lost_found_claim_handovers (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null unique
    references public.lost_found_claims (id) on delete cascade,
  status text not null default 'proposed'
    check (status in ('proposed', 'agreed', 'handed_over',
                      'confirmed', 'cancelled', 'disputed')),
  place text not null default ''
    check (char_length(place) <= 120),
  meet_at timestamptz,
  proposed_by uuid,
  cancel_reason text not null default ''
    check (char_length(cancel_reason) <= 200),
  cancelled_by uuid,
  dispute_note text not null default ''
    check (char_length(dispute_note) <= 200),
  handed_over_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lost_found_handovers_status_idx
  on public.lost_found_claim_handovers (status, updated_at desc);

alter table public.lost_found_claim_handovers
  enable row level security;
revoke all on public.lost_found_claim_handovers
  from public, anon, authenticated;
grant select on public.lost_found_claim_handovers to authenticated;
drop policy if exists "Handover parties view handovers"
  on public.lost_found_claim_handovers;
create policy "Handover parties view handovers"
  on public.lost_found_claim_handovers
  for select to authenticated
  using (exists (select 1 from public.lost_found_claims c
                 where c.id = claim_id
                   and (select auth.uid())
                       in (c.owner_id, c.claimant_id)));

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime'
                   and schemaname = 'public'
                   and tablename = 'lost_found_claim_handovers') then
    alter publication supabase_realtime
      add table public.lost_found_claim_handovers;
  end if;
end $$;

create or replace function public.lost_found_handover_enabled()
returns boolean language sql stable security definer
set search_path = '' as $$
  select not exists (select 1 from public.site_settings
    where key in ('lost_found_handover_enabled',
                  'lost_found_claims_enabled')
      and value = 'false');
$$;
revoke all on function public.lost_found_handover_enabled()
  from public, anon, authenticated;

-- One participant-only state machine. Propose/accept/
-- counter/handed-over/dispute need the feature on; cancel
-- and confirm always work so an existing handover can
-- finish. Confirm resolves claim + listing exactly like
-- respond_lost_found_claim 'resolve'.
create or replace function public.update_lost_found_handover(
  p_claim_id uuid, p_action text,
  p_place text default null, p_meet_at timestamptz default null,
  p_note text default null)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_claim public.lost_found_claims%rowtype;
  v_h public.lost_found_claim_handovers%rowtype;
  v_place text := trim(coalesce(p_place, ''));
  v_note text := trim(coalesce(p_note, ''));
  v_enabled boolean := public.lost_found_handover_enabled();
  v_is_owner boolean;
begin
  if v_me is null then raise exception 'Sign-in required'; end if;
  select * into v_claim from public.lost_found_claims
   where id = p_claim_id for update;
  if not found or v_me not in (v_claim.owner_id, v_claim.claimant_id) then
    raise exception 'Claim not found';
  end if;
  v_is_owner := v_me = v_claim.owner_id;
  select * into v_h from public.lost_found_claim_handovers
   where claim_id = p_claim_id for update;

  if p_action in ('propose', 'counter') then
    if not v_enabled then raise exception 'Handover is off'; end if;
    if v_claim.status <> 'accepted' then
      raise exception 'Claim is not accepted';
    end if;
    if char_length(v_place) not between 1 and 120
       or p_meet_at is null or p_meet_at <= now() then
      raise exception 'Place and future time required';
    end if;
    if p_action = 'propose' then
      if found and v_h.status not in ('cancelled', 'disputed') then
        raise exception 'A handover is already arranged';
      end if;
    else
      if not found or v_h.status <> 'proposed'
         or v_h.proposed_by = v_me then
        raise exception 'Nothing to counter-propose';
      end if;
    end if;
    insert into public.lost_found_claim_handovers
      (claim_id, status, place, meet_at, proposed_by,
       cancel_reason, cancelled_by, dispute_note,
       handed_over_at, confirmed_at, updated_at)
    values (p_claim_id, 'proposed', v_place, p_meet_at, v_me,
            '', null, '', null, null, now())
    on conflict (claim_id) do update
      set status = 'proposed', place = excluded.place,
          meet_at = excluded.meet_at,
          proposed_by = excluded.proposed_by,
          cancel_reason = '', cancelled_by = null,
          dispute_note = '', handed_over_at = null,
          confirmed_at = null, updated_at = now();
    perform public.bump_lifetime_stat(
      'lost_found_handover_proposals');
    perform public.bump_daily_stat(
      'lost_found_handover_proposals');
  elsif p_action = 'accept' then
    if not v_enabled then raise exception 'Handover is off'; end if;
    if v_claim.status <> 'accepted' or not found
       or v_h.status <> 'proposed' or v_h.proposed_by = v_me then
      raise exception 'Nothing to accept';
    end if;
    update public.lost_found_claim_handovers
       set status = 'agreed', updated_at = now()
     where claim_id = p_claim_id;
    perform public.bump_lifetime_stat('lost_found_handover_agreed');
  elsif p_action = 'handed_over' then
    if not v_enabled then raise exception 'Handover is off'; end if;
    if not v_is_owner or v_claim.status <> 'accepted'
       or not found or v_h.status <> 'agreed' then
      raise exception 'Handover is not agreed';
    end if;
    update public.lost_found_claim_handovers
       set status = 'handed_over', handed_over_at = now(),
           updated_at = now()
     where claim_id = p_claim_id;
    perform public.bump_lifetime_stat(
      'lost_found_handover_handed_over');
  elsif p_action = 'confirm' then
    if v_is_owner or not found
       or v_h.status not in ('handed_over', 'disputed') then
      raise exception 'Nothing to confirm';
    end if;
    update public.lost_found_claim_handovers
       set status = 'confirmed', confirmed_at = now(),
           updated_at = now()
     where claim_id = p_claim_id;
    update public.lost_found_claims
       set status = 'resolved', updated_at = now()
     where id = p_claim_id;
    update public.lost_found_items set status = 'resolved'
     where id = v_claim.item_id and status = 'approved';
    update public.lost_found_claims
       set status = 'closed', updated_at = now()
     where item_id = v_claim.item_id and id <> p_claim_id
       and status in ('open', 'accepted');
    perform public.bump_lifetime_stat(
      'lost_found_handover_confirmed');
    perform public.bump_lifetime_stat('lost_found_claims_resolved');
  elsif p_action = 'cancel' then
    if not found or v_h.status not in ('proposed', 'agreed') then
      raise exception 'Nothing to cancel';
    end if;
    if char_length(v_note) not between 1 and 200 then
      raise exception 'Reason required';
    end if;
    update public.lost_found_claim_handovers
       set status = 'cancelled', cancel_reason = v_note,
           cancelled_by = v_me, updated_at = now()
     where claim_id = p_claim_id;
    perform public.bump_lifetime_stat(
      'lost_found_handover_cancelled');
  elsif p_action = 'dispute' then
    if not v_enabled then raise exception 'Handover is off'; end if;
    if v_is_owner or not found or v_h.status <> 'handed_over' then
      raise exception 'Nothing to dispute';
    end if;
    if char_length(v_note) not between 1 and 200 then
      raise exception 'Note required';
    end if;
    update public.lost_found_claim_handovers
       set status = 'disputed', dispute_note = v_note,
           updated_at = now()
     where claim_id = p_claim_id;
    perform public.bump_lifetime_stat(
      'lost_found_handover_disputed');
  else
    raise exception 'That action is not available';
  end if;
  update public.lost_found_claims set updated_at = now()
   where id = p_claim_id and status <> 'resolved';
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.update_lost_found_handover(
  uuid, text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.update_lost_found_handover(
  uuid, text, text, timestamptz, text) to authenticated;

create or replace function public.admin_lost_found_handover_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'lostFoundHandoverProposals', public.lifetime_stat(
      'lost_found_handover_proposals'),
    'lostFoundHandoverProposalsToday', public.daily_stat(
      'lost_found_handover_proposals'),
    'lostFoundHandoverAgreed', public.lifetime_stat(
      'lost_found_handover_agreed'),
    'lostFoundHandoverHandedOver', public.lifetime_stat(
      'lost_found_handover_handed_over'),
    'lostFoundHandoverConfirmed', public.lifetime_stat(
      'lost_found_handover_confirmed'),
    'lostFoundHandoverCancelled', public.lifetime_stat(
      'lost_found_handover_cancelled'),
    'lostFoundHandoverDisputed', public.lifetime_stat(
      'lost_found_handover_disputed'),
    'lostFoundHandoverOpenNow', (select count(*)
      from public.lost_found_claim_handovers
      where status in ('proposed', 'agreed', 'handed_over',
                       'disputed')));
end $$;
revoke all on function public.admin_lost_found_handover_stats()
  from public, anon, authenticated;
grant execute on function public.admin_lost_found_handover_stats()
  to authenticated;

-- Skill swap category filter: count uses only.
create or replace function
  public.record_people_skill_swap_category_filter()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign-in required';
  end if;
  if exists (select 1 from public.site_settings
             where key in ('people_skill_swap_enabled',
                 'people_skill_swap_category_filter_enabled')
               and value = 'false') then
    raise exception 'Category filter is off';
  end if;
  perform public.bump_lifetime_stat(
    'people_skill_swap_category_filter_uses');
  perform public.bump_daily_stat(
    'people_skill_swap_category_filter_uses');
  return jsonb_build_object('ok', true);
end $$;
revoke all on function
  public.record_people_skill_swap_category_filter()
  from public, anon, authenticated;
grant execute on function
  public.record_people_skill_swap_category_filter()
  to authenticated;

create or replace function
  public.admin_people_skill_swap_category_filter_stats()
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role')
       is distinct from 'admin' then
    raise exception 'Administrator access required';
  end if;
  return jsonb_build_object(
    'peopleSkillSwapCategoryFilterUses', public.lifetime_stat(
      'people_skill_swap_category_filter_uses'),
    'peopleSkillSwapCategoryFilterUsesToday', public.daily_stat(
      'people_skill_swap_category_filter_uses'));
end $$;
revoke all on function
  public.admin_people_skill_swap_category_filter_stats()
  from public, anon, authenticated;
grant execute on function
  public.admin_people_skill_swap_category_filter_stats()
  to authenticated;
