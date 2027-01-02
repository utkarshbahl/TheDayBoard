"use client";

/** tldraw club planning whiteboard — heavy, own lazy chunk on open. */
import * as React from "react";
import { getSnapshot, loadSnapshot, Tldraw, type Editor } from "tldraw";
import { Button } from "@/components/ui/button";
import { loadClubBoard, saveClubBoard } from "@/lib/data/club-boards";

import "tldraw/tldraw.css";

export function TldrawBoard({ clubName }: { clubName: string }) {
  const editorRef = React.useRef<Editor | null>(null);
  const [status, setStatus] = React.useState("");

  return (
    <div className="grid gap-2">
      <div className="relative h-[60dvh] overflow-hidden rounded-[var(--radius)] border border-border">
        <Tldraw
          onMount={(editor) => {
            editorRef.current = editor;
            void loadClubBoard(clubName, "tldraw").then((data) => {
              if (data?.snapshot) {
                try {
                  loadSnapshot(editor.store, data.snapshot as never);
                } catch {
                  // Corrupt/old snapshot: start clean rather than crash.
                }
              }
            });
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={() => {
            const editor = editorRef.current;
            if (!editor) return;
            const snapshot = getSnapshot(editor.store);
            void saveClubBoard(clubName, "tldraw", {
              snapshot: snapshot as unknown as Record<string, unknown>,
            }).then((ok) =>
              setStatus(ok ? "Whiteboard saved for the club." : "Could not save — sign in and try again."),
            );
          }}
        >
          Save whiteboard
        </Button>
        <span role="status" className="text-sm font-semibold text-cobalt-muted">
          {status}
        </span>
      </div>
    </div>
  );
}
