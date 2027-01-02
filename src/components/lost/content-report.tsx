"use client";

/**
 * Shared "Report" affordance for user content (Lost & Found, Jam
 * chat, club announcements). The button shell is tiny; the dialog
 * chunk loads only when Report is pressed (2027-01-02 first-load
 * trim), so Dialog never weighs listing pages' first paint.
 * Signed-out visitors see why they cannot report instead of a
 * dead button.
 */
import { Flag } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import type { ReportTargetKind } from "@/lib/data/lost";
import { cn } from "@/lib/utils";

const ReportDialog = dynamic(() => import("./content-report-dialog").then((m) => m.ReportDialog), {
  ssr: false,
});

export function ReportButton({
  kind,
  targetId,
  targetLabel,
  signedIn,
  className,
}: {
  kind: ReportTargetKind;
  targetId: string;
  targetLabel: string;
  /** Null/unknown is treated as signed out: reporting needs an account. */
  signedIn: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);

  return (
    <>
      <button
        type="button"
        className={cn(
          "inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta",
          className,
        )}
        aria-label={`Report ${targetLabel}`}
        onClick={() => setOpen(true)}
      >
        <Flag aria-hidden className="size-4" />
        {sent ? "Reported ✓" : "Report"}
      </button>
      {open ? (
        <ReportDialog
          kind={kind}
          targetId={targetId}
          targetLabel={targetLabel}
          signedIn={signedIn}
          open={open}
          onOpenChange={setOpen}
          onSent={() => setSent(true)}
        />
      ) : null}
    </>
  );
}
