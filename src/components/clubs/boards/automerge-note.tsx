"use client";

/**
 * Automerge offline-first club note: edits work fully offline in an
 * Automerge document saved on this device; on reconnect it merges
 * with the club's saved copy (CRDT merge, no conflicts, no lost
 * edits) and syncs back through club_boards (RLS). Distinct from
 * Yjs live notes — this document is never edited by two CRDTs.
 * Cleared on sign-out with the other offline data.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { loadClubBoard, saveClubBoard } from "@/lib/data/club-boards";

interface NoteDoc {
  [key: string]: string | number;
  text: string;
  updatedAt: number;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function AutomergeNote({ clubName }: { clubName: string }) {
  const [text, setText] = React.useState("");
  const [status, setStatus] = React.useState("Loading offline note…");
  const docRef = React.useRef<NoteDoc | null>(null);
  const storageKey = `${STORAGE_KEYS.clubOfflineNote}:${clubName}`;

  const persistLocal = React.useCallback(async () => {
    const Automerge = await import("@automerge/automerge");
    if (!docRef.current) return;
    try {
      localStorage.setItem(storageKey, toBase64(Automerge.save(docRef.current as never)));
    } catch {
      // Best-effort.
    }
  }, [storageKey]);

  const sync = React.useCallback(async () => {
    const Automerge = await import("@automerge/automerge");
    if (!docRef.current) return;
    if (!navigator.onLine) {
      setStatus("Offline — edits are saved on this device and will merge when you reconnect.");
      return;
    }
    const remote = await loadClubBoard(clubName, "automerge");
    if (typeof remote?.state === "string" && remote.state) {
      try {
        const remoteDoc = Automerge.load<NoteDoc>(fromBase64(remote.state));
        docRef.current = Automerge.merge(docRef.current as never, remoteDoc as never) as NoteDoc;
        setText(docRef.current.text ?? "");
      } catch {
        // Keep the local document.
      }
    }
    const ok = await saveClubBoard(clubName, "automerge", {
      state: toBase64(Automerge.save(docRef.current as never)),
    });
    await persistLocal();
    setStatus(ok ? "Synced — offline edits merged with the club copy." : "Saved on this device; sync will retry.");
  }, [clubName, persistLocal]);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const Automerge = await import("@automerge/automerge");
      if (cancelled) return;
      let doc: NoteDoc;
      try {
        const saved = localStorage.getItem(storageKey);
        doc = saved
          ? (Automerge.load<NoteDoc>(fromBase64(saved)) as NoteDoc)
          : (Automerge.from<NoteDoc>({ text: "", updatedAt: Date.now() }) as NoteDoc);
      } catch {
        doc = Automerge.from<NoteDoc>({ text: "", updatedAt: Date.now() }) as NoteDoc;
      }
      docRef.current = doc;
      setText(doc.text ?? "");
      setStatus(navigator.onLine ? "Ready — edits save offline and merge on sync." : "Offline — edits save on this device.");
      if (navigator.onLine) void sync();
    })();
    const onOnline = () => void sync();
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
    };
  }, [storageKey, sync]);

  return (
    <div className="grid gap-2">
      <p role="status" className="text-sm font-semibold text-cobalt-muted">
        {status}
      </p>
      <textarea
        value={text}
        aria-label={`${clubName} offline note`}
        placeholder="Write here even with no signal — it merges with the club copy later…"
        className="min-h-56 w-full rounded-[var(--radius)] border border-border bg-cobalt-inner p-4 font-medium shadow-depth-inner outline-none focus-visible:border-cobalt-cta"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          void (async () => {
            const Automerge = await import("@automerge/automerge");
            if (!docRef.current) return;
            docRef.current = Automerge.change(docRef.current as never, (draft: NoteDoc) => {
              draft.text = next;
              draft.updatedAt = Date.now();
            }) as NoteDoc;
            await persistLocal();
          })();
        }}
      />
      <Button type="button" variant="secondary" onClick={() => void sync()}>
        Sync / merge now
      </Button>
    </div>
  );
}
