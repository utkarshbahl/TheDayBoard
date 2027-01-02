"use client";

/** Excalidraw club notes sketch — heavy, own lazy chunk on open. */
import { Excalidraw } from "@excalidraw/excalidraw";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { loadClubBoard, saveClubBoard } from "@/lib/data/club-boards";

import "@excalidraw/excalidraw/index.css";

export function ExcalidrawBoard({ clubName }: { clubName: string }) {
  const [initial, setInitial] = React.useState<Record<string, unknown> | null | undefined>(undefined);
  const [status, setStatus] = React.useState("");
  const elementsRef = React.useRef<readonly unknown[]>([]);

  React.useEffect(() => {
    let cancelled = false;
    void loadClubBoard(clubName, "excalidraw").then((data) => {
      if (!cancelled) setInitial(data);
    });
    return () => {
      cancelled = true;
    };
  }, [clubName]);

  if (initial === undefined) return <p className="font-medium text-cobalt-muted">Loading sketch…</p>;
  const dark = document.documentElement.dataset.theme !== "light";
  return (
    <div className="grid gap-2">
      <div className="h-[60dvh] overflow-hidden rounded-[var(--radius)] border border-border">
        <Excalidraw
          theme={dark ? "dark" : "light"}
          initialData={
            initial?.elements
              ? { elements: initial.elements as never, scrollToContent: true }
              : undefined
          }
          onChange={(elements) => {
            elementsRef.current = elements as readonly unknown[];
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={() => {
            void saveClubBoard(clubName, "excalidraw", {
              elements: elementsRef.current as unknown[],
            }).then((ok) => setStatus(ok ? "Sketch saved for the club." : "Could not save — sign in and try again."));
          }}
        >
          Save sketch
        </Button>
        <span role="status" className="text-sm font-semibold text-cobalt-muted">
          {status}
        </span>
      </div>
    </div>
  );
}
