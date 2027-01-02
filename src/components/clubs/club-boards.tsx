"use client";

/**
 * Club boards launcher: four distinct surfaces per club, each a
 * lazy chunk that loads only on open (Excalidraw/tldraw are heavy —
 * zero first-load cost). Admin toggle clubs_boards_enabled.
 */
import dynamic from "next/dynamic";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ClubBoardKind } from "@/lib/data/club-boards";
import { useClubsBoardsEnabled } from "@/lib/data/hooks";

const ExcalidrawBoard = dynamic(() => import("./boards/excalidraw-board").then((m) => m.ExcalidrawBoard), {
  ssr: false,
});
const TldrawBoard = dynamic(() => import("./boards/tldraw-board").then((m) => m.TldrawBoard), {
  ssr: false,
});
const YjsNotes = dynamic(() => import("./boards/yjs-notes").then((m) => m.YjsNotes), { ssr: false });
const AutomergeNote = dynamic(() => import("./boards/automerge-note").then((m) => m.AutomergeNote), {
  ssr: false,
});

const BOARDS: { kind: ClubBoardKind; label: string; title: string; blurb: string }[] = [
  {
    kind: "excalidraw",
    label: "Sketch",
    title: "Notes sketch",
    blurb: "Hand-drawn sketch board for club notes and diagrams.",
  },
  {
    kind: "tldraw",
    label: "Whiteboard",
    title: "Planning whiteboard",
    blurb: "Infinite whiteboard for planning events and ideas.",
  },
  {
    kind: "yjs",
    label: "Live notes",
    title: "Live collaborative notes",
    blurb: "Type together — edits sync live to everyone with this open.",
  },
  {
    kind: "automerge",
    label: "Offline note",
    title: "Offline note",
    blurb: "Write offline; it merges with the club copy when you reconnect.",
  },
];

export function ClubBoards({ clubName }: { clubName: string }) {
  const enabled = useClubsBoardsEnabled();
  const [openKind, setOpenKind] = React.useState<ClubBoardKind | null>(null);
  if (enabled.data === false) return null;
  const active = BOARDS.find((board) => board.kind === openKind);
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {BOARDS.map((board) => (
          <Button
            key={board.kind}
            type="button"
            variant="secondary"
            size="compact"
            onClick={() => setOpenKind(board.kind)}
          >
            {board.label}
          </Button>
        ))}
      </div>
      <Dialog open={openKind !== null} onOpenChange={(open) => !open && setOpenKind(null)}>
        <DialogContent className="max-w-[var(--dimension-modal-lg)]">
          <DialogHeader>
            <DialogTitle>
              {clubName} · {active?.title}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm font-medium text-cobalt-muted">{active?.blurb}</p>
          {openKind === "excalidraw" ? <ExcalidrawBoard clubName={clubName} /> : null}
          {openKind === "tldraw" ? <TldrawBoard clubName={clubName} /> : null}
          {openKind === "yjs" ? <YjsNotes clubName={clubName} /> : null}
          {openKind === "automerge" ? <AutomergeNote clubName={clubName} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
