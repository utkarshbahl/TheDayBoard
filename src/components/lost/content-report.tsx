"use client";

// Shared "Report" affordance for user content (Lost & Found, Jam
// chat, club announcements). One dialog, one submit path
// (content_reports); signed-out visitors see why they cannot report
// instead of a dead button. Popup blurs the background and locks
// scroll via the central Dialog.
import { Flag } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  REPORT_REASONS,
  type ReportReasonId,
  type ReportTargetKind,
  submitContentReport,
} from "@/lib/data/lost";
import { plainError } from "@/lib/data/plain-error";
import { cn } from "@/lib/utils";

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
  const [reason, setReason] = useState<ReportReasonId>("spam");
  const [detail, setDetail] = useState("");
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    setSending(true);
    setStatus("");
    try {
      await submitContentReport({ kind, targetId, targetLabel, reason, detail });
      setSent(true);
      setStatus("Thanks — a moderator will take a look.");
    } catch (error) {
      setStatus(plainError(error, "Report could not be sent. Please try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setStatus("");
          setDetail("");
        }
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta",
            className,
          )}
          aria-label={`Report ${targetLabel}`}
        >
          <Flag aria-hidden className="size-4" />
          {sent ? "Reported ✓" : "Report"}
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-[var(--dimension-card-md)]">
        <DialogHeader>
          <DialogTitle>Report this content</DialogTitle>
          <DialogDescription>
            {targetLabel}. Reports go to the site admin; the author is not told who reported.
          </DialogDescription>
        </DialogHeader>
        {signedIn ? (
          <div className="grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-[length:var(--type-small)] font-extrabold">Reason</legend>
              <div className="flex flex-wrap gap-2">
                {REPORT_REASONS.map((option) => (
                  <label
                    key={option.id}
                    className="flex min-h-[var(--control-height)] cursor-pointer items-center gap-2 rounded-full border border-border bg-[image:var(--glass-fill)] px-[var(--pill-pad-x)] text-xs font-extrabold text-cobalt-muted shadow-depth-inner has-checked:border-cobalt-cta has-checked:text-cobalt-text hover:bg-cobalt-cta hover:text-cobalt-cta-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-cobalt-cta"
                  >
                    <input
                      type="radio"
                      name={`report-reason-${targetId}`}
                      value={option.id}
                      checked={reason === option.id}
                      onChange={() => setReason(option.id)}
                      className="sr-only"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-1.5">
              <Label htmlFor={`report-detail-${targetId}`}>Anything else? (optional)</Label>
              <textarea
                id={`report-detail-${targetId}`}
                value={detail}
                onChange={(event) => setDetail(event.target.value)}
                maxLength={500}
                rows={3}
                className="w-full rounded-[var(--radius-inner)] border border-border bg-cobalt-inner px-5 py-3 text-sm font-medium text-cobalt-text shadow-depth-inner transition-[border-color,box-shadow] duration-[var(--motion-fast)] outline-none placeholder:text-cobalt-muted/70 focus-visible:border-cobalt-cta focus-visible:ring-[length:var(--dimension-dot)] focus-visible:ring-cobalt-cta/25 max700:text-base"
                placeholder="What should the moderator know?"
              />
            </div>
            <p role="status" aria-live="polite" className="min-h-5 text-sm font-semibold">
              {status}
            </p>
          </div>
        ) : (
          <p className="text-sm font-medium text-cobalt-muted">
            Sign in to report content, so reports can be checked and spam accounts stopped.
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="secondary" className="flex-1" onClick={() => setOpen(false)}>
            {sent ? "Done" : "Cancel"}
          </Button>
          {signedIn && !sent ? (
            <Button
              type="button"
              className="flex-1"
              disabled={sending}
              aria-busy={sending || undefined}
              onClick={() => void submit()}
            >
              {sending ? "Sending…" : "Send report"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
