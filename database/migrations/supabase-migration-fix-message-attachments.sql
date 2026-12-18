-- Restore the attachment limits expected by the composer and storage policy
-- when a settings row is missing from an older or partially migrated database.
insert into public.site_settings (key, value) values
  ('private_message_attachment_max_bytes', '10485760'),
  ('private_message_attachment_mime_types', 'image/jpeg,image/png,image/webp,application/pdf'),
  ('private_message_attachments_enabled', 'true')
on conflict (key) do nothing;

-- Keep uploads usable if either limits row is later removed. Admin configured
-- values still take precedence over these defaults.
drop policy if exists "Participants upload own message attachments" on storage.objects;
create policy "Participants upload own message attachments" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'direct-message-attachments'
  and not exists (
    select 1 from public.site_settings
    where key = 'private_message_attachments_enabled' and value = 'false'
  )
  and case
    when coalesce(metadata->>'contentLength', metadata->>'size') ~ '^[0-9]+$'
    then coalesce(metadata->>'contentLength', metadata->>'size')::bigint <= coalesce((
      select case when value ~ '^[0-9]{1,18}$' then value::bigint end
      from public.site_settings where key = 'private_message_attachment_max_bytes'
    ), 10485760)
    else false
  end
  and coalesce(
    metadata->>'mimetype' = any(string_to_array(coalesce((
      select value from public.site_settings
      where key = 'private_message_attachment_mime_types'
    ), 'image/jpeg,image/png,image/webp,application/pdf'), ',')),
    false
  )
  and (storage.foldername(name))[2] = auth.uid()::text
  and exists (
    select 1 from public.direct_conversations c
    where c.id = (storage.foldername(name))[1]::uuid
      and public.can_access_direct_conversation(c.user_one, c.user_two)
  )
);
