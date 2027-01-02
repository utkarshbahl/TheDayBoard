"use client";

/**
 * Yjs live collaborative club notes over Supabase Realtime broadcast
 * (no new server/service): edits sync live to everyone with the
 * note open, and the Yjs state persists to club_boards (RLS) so it
 * survives reloads. Two-client live sync is implemented via
 * broadcast updates; it is reported unproven until tested with two
 * signed-in clients.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { loadClubBoard, saveClubBoard } from "@/lib/data/club-boards";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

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

export function YjsNotes({ clubName }: { clubName: string }) {
  const [text, setText] = React.useState("");
  const [status, setStatus] = React.useState("Connecting…");
  const docRef = React.useRef<import("yjs").Doc | null>(null);
  const applyingRemote = React.useRef(false);

  React.useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<Awaited<ReturnType<typeof getSupabaseBrowserClient>>["channel"]> | null =
      null;
    let saveTimer: number | undefined;
    void (async () => {
      const Y = await import("yjs");
      if (cancelled) return;
      const doc = new Y.Doc();
      docRef.current = doc;
      const shared = doc.getText("notes");
      const saved = await loadClubBoard(clubName, "yjs");
      if (typeof saved?.state === "string" && saved.state) {
        try {
          Y.applyUpdate(doc, fromBase64(saved.state));
        } catch {
          // Ignore corrupt saved state.
        }
      }
      setText(shared.toString());
      shared.observe(() => {
        applyingRemote.current = true;
        setText(shared.toString());
        applyingRemote.current = false;
      });

      const supabase = await getSupabaseBrowserClient();
      channel = supabase.channel(`club-notes-${clubName}`, {
        config: { broadcast: { self: false } },
      });
      channel
        .on("broadcast", { event: "yjs-update" }, (message: { payload?: { update?: string } }) => {
          const update = message.payload?.update;
          if (update) {
            try {
              Y.applyUpdate(doc, fromBase64(update), "remote");
            } catch {
              // Ignore malformed updates.
            }
          }
        })
        .subscribe((state: string) => {
          if (!cancelled) setStatus(state === "SUBSCRIBED" ? "Live — edits sync to everyone here." : "Connecting…");
        });

      doc.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin === "remote") return;
        void channel?.send({
          type: "broadcast",
          event: "yjs-update",
          payload: { update: toBase64(update) },
        });
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          void saveClubBoard(clubName, "yjs", {
            state: toBase64(Y.encodeStateAsUpdate(doc)),
          });
        }, 1200);
      });
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(saveTimer);
      if (channel) void channel.unsubscribe();
      docRef.current?.destroy();
      docRef.current = null;
    };
  }, [clubName]);

  return (
    <div className="grid gap-2">
      <p role="status" className="text-sm font-semibold text-cobalt-muted">
        {status}
      </p>
      <textarea
        value={text}
        aria-label={`${clubName} live collaborative notes`}
        placeholder="Type together — everyone with this open sees edits live…"
        className="min-h-56 w-full rounded-[var(--radius)] border border-border bg-cobalt-inner p-4 font-medium shadow-depth-inner outline-none focus-visible:border-cobalt-cta"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          const doc = docRef.current;
          if (!doc || applyingRemote.current) return;
          const shared = doc.getText("notes");
          doc.transact(() => {
            shared.delete(0, shared.length);
            shared.insert(0, next);
          });
        }}
      />
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          void (async () => {
            const Y = await import("yjs");
            const doc = docRef.current;
            if (!doc) return;
            const ok = await saveClubBoard(clubName, "yjs", {
              state: toBase64(Y.encodeStateAsUpdate(doc)),
            });
            setStatus(ok ? "Notes saved." : "Could not save — sign in and try again.");
          })();
        }}
      >
        Save now
      </Button>
    </div>
  );
}
