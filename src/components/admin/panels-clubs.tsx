"use client";

// Campus group: Club Notes — one rich note per club (Tiptap JSON in
// site_settings club_notes), shown on the public Clubs page under
// that club. Editing lives only here in Admin; the public page only
// renders the saved note.
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

// Tiptap is heavy and Admin-only: load it on demand, not in the
// Admin first-load bundle.
const RichTextEditor = dynamic(
  () => import("@/components/ui/rich-text-editor").then((m) => m.RichTextEditor),
  { ssr: false },
);

import { fetchClubNotes, saveClubNotes } from "@/lib/data/admin";
import { CLUBS, type RichTextNode, richTextHasText } from "@/lib/data/clubs";
import { Panel, QueryState, RefreshButton, StatusMessage, selectClassName, useAdminQuery } from "./ui";

export function ClubNotesPanel() {
  const notes = useAdminQuery(["club-notes"], fetchClubNotes);
  const [clubName, setClubName] = useState(CLUBS[0].name);
  const [draft, setDraft] = useState<RichTextNode | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  // The club+saved-doc the draft was seeded from, so a background
  // refetch never clobbers unsaved edits.
  const seededRef = useRef("");

  const savedDoc = notes.data?.[clubName] ?? null;
  useEffect(() => {
    if (!notes.data || dirty) return;
    const seed = `${clubName}:${JSON.stringify(savedDoc)}`;
    if (seededRef.current !== seed) {
      seededRef.current = seed;
      setDraft(savedDoc);
    }
  }, [notes.data, clubName, savedDoc, dirty]);

  const pickClub = (name: string) => {
    setClubName(name);
    setDirty(false);
    setMessage("");
    seededRef.current = "";
    setDraft(notes.data?.[name] ?? null);
  };

  const save = async () => {
    if (!notes.data) return;
    setSaving(true);
    setMessage("Saving note...");
    try {
      const next = { ...notes.data };
      if (richTextHasText(draft)) next[clubName] = draft as RichTextNode;
      else delete next[clubName];
      await saveClubNotes(next);
      setDirty(false);
      seededRef.current = "";
      await notes.refetch();
      setMessage(
        richTextHasText(draft)
          ? `Note saved for ${clubName}. It now shows on the Clubs page.`
          : `Note cleared for ${clubName}.`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Note could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      kicker="Campus"
      title="Club notes"
      blurb="Pick a club and write its note. The saved note appears on the Clubs page under that club; clear the text and save to remove it."
      actions={
        <RefreshButton
          fetching={notes.isFetching}
          onRefresh={() => {
            setDirty(false);
            seededRef.current = "";
            void notes.refetch();
          }}
        />
      }
    >
      <QueryState query={notes} loadingLabel="Loading club notes...">
        {(data) => (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={`${selectClassName} compact:w-auto compact:min-w-56`}
                value={clubName}
                onChange={(event) => pickClub(event.target.value)}
                aria-label="Club to edit"
              >
                {CLUBS.map((club) => (
                  <option key={club.name} value={club.name}>
                    {club.name}
                  </option>
                ))}
              </select>
              {data[clubName] ? <Badge variant="secondary">Note saved</Badge> : null}
              {dirty ? <Badge>Unsaved changes</Badge> : null}
            </div>
            <RichTextEditor
              value={draft}
              ariaLabel={`Note for ${clubName}`}
              disabled={saving}
              onChange={(doc) => {
                setDraft(doc);
                setDirty(true);
              }}
            />
            <div>
              <Button
                type="button"
                disabled={saving || !dirty}
                aria-busy={saving || undefined}
                className="w-full compact:w-auto"
                onClick={() => void save()}
              >
                {saving ? "Saving..." : "Save note"}
              </Button>
            </div>
            <StatusMessage text={message} />
          </div>
        )}
      </QueryState>
    </Panel>
  );
}
