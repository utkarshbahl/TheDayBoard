-- Remove Messages voice notes completely. Existing message rows stay in
-- chat history as their plain text body; only their audio attachment
-- rows are removed. Storage objects are not deleted from SQL because
-- Supabase requires the Storage API for object deletion; removing the
-- attachment rows makes those objects inaccessible through message RLS.

delete from public.direct_message_attachments a
using public.direct_messages m
where m.id = a.message_id
  and a.attachment_type like 'audio/%'
  and m.body = 'Voice note';

update public.direct_messages
set attachment_path = null,
    attachment_name = null,
    attachment_type = null,
    attachment_size = null
where body = 'Voice note'
  and attachment_type like 'audio/%';

drop trigger if exists lifetime_voice_notes on public.direct_message_attachments;
drop function if exists public.lifetime_voice_note_trigger();

alter table public.direct_message_attachments
  drop column if exists duration_seconds;

delete from public.site_settings
where key in (
  'private_message_voice_notes_enabled',
  'private_message_voice_note_max_seconds'
);

delete from public.lifetime_stat_counters
where stat_key in ('voice_notes', 'voice_note_seconds', 'voice_note_bytes');
delete from public.daily_stat_counters
where stat_key = 'voice_notes';

-- Attachment rows: configured attachment types only, never audio.
drop policy if exists "Senders attach own uploaded files to messages"
  on public.direct_message_attachments;
create policy "Senders attach own uploaded files to messages"
  on public.direct_message_attachments for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and attachment_type not like 'audio/%'
    and not exists (select 1 from public.site_settings
      where key = 'private_message_attachments_enabled' and value = 'false')
    and attachment_path ~ ('^' || (
      select c.id::text from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_attachments.message_id and m.sender_id = auth.uid())
      || '/' || auth.uid()::text || '/[^/]+$')
    and exists (select 1 from public.direct_messages m
      join public.direct_conversations c on c.id = m.conversation_id
      where m.id = direct_message_attachments.message_id
        and m.sender_id = auth.uid()
        and public.can_access_direct_conversation(c.user_one, c.user_two))
  );

-- Storage uploads: configured MIME list only, never audio.
drop policy if exists "Participants upload own message attachments" on storage.objects;
create policy "Participants upload own message attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'direct-message-attachments'
    and coalesce(metadata->>'mimetype', '') not like 'audio/%'
    and not exists (select 1 from public.site_settings
      where key = 'private_message_attachments_enabled' and value = 'false')
    and case
      when coalesce(metadata->>'contentLength', metadata->>'size') ~ '^[0-9]+$'
      then coalesce(metadata->>'contentLength', metadata->>'size')::bigint <= coalesce((
        select case when value ~ '^[0-9]{1,18}$' then value::bigint end
        from public.site_settings where key = 'private_message_attachment_max_bytes'), 10485760)
      else false end
    and coalesce(metadata->>'mimetype', '') = any(string_to_array(coalesce((
      select value from public.site_settings
      where key = 'private_message_attachment_mime_types'), ''), ','))
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (select 1 from public.direct_conversations c
      where c.id = ((storage.foldername(objects.name))[1])::uuid
        and public.can_access_direct_conversation(c.user_one, c.user_two))
  );

-- Admin upgrade stats without voice-note fields.
create or replace function public.admin_upgrade_stats()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.jwt() -> 'app_metadata' ->> 'role') <> 'admin' then
    raise exception 'Admin only';
  end if;
  return jsonb_build_object(
    'publicRoomsNow', (select count(*) from public.listening_rooms
      where is_public and expires_at > now()),
    'roomsMadePublic', public.lifetime_stat('jam_rooms_made_public'),
    'roomsMadePublicToday', public.daily_stat('jam_rooms_made_public'),
    'lyricsUses', public.lifetime_stat('jam_lyrics_uses'),
    'lyricsUsesToday', public.daily_stat('jam_lyrics_uses'),
    'lyricsFound', public.lifetime_stat('jam_lyrics_found'),
    'lyricsNotFound', public.lifetime_stat('jam_lyrics_not_found'),
    'challenges', public.lifetime_stat('game_challenges'),
    'challengesToday', public.daily_stat('game_challenges'),
    'challengesPending', (select count(*) from public.game_challenges where status = 'pending'),
    'challengesActive', (select count(*) from public.game_challenges where status = 'active'),
    'challengesCompleted', public.lifetime_stat('game_challenges_completed'),
    'challengesAccepted', public.lifetime_stat('game_challenges_accepted'),
    'challengesDeclined', public.lifetime_stat('game_challenges_declined')
  );
end $$;

revoke all on function public.admin_upgrade_stats() from public, anon;
grant execute on function public.admin_upgrade_stats() to authenticated;
