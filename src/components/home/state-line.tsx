"use client";

import { cn } from "@/lib/utils";

// Small honest state line under a live card: refresh failures keep
// the old data visible and offer Retry (legacy dashboard-state).
export function StateLine({
  text,
  onRetry,
  className,
}: {
  text: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  if (!text && !onRetry) return null;
  return (
    <span
      className={cn(
        "relative z-[var(--z-raised)] mt-2 flex flex-wrap items-center gap-2 text-[length:var(--type-meta)] leading-[var(--leading-relaxed)] font-semibold text-cobalt-muted",
        className,
      )}
    >
      {text}
      {onRetry ? (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRetry();
          }}
          className="inline-flex min-h-[var(--control-height)] items-center rounded-full border border-border bg-[image:var(--glass-fill)] px-[var(--space-lg)] py-[var(--space-sm)] font-extrabold text-cobalt-cta shadow-depth-control transition-colors hover:border-cobalt-cta"
        >
          Retry
        </button>
      ) : null}
    </span>
  );
}

/** Query error -> legacy state wording, based on whether data exists. */
export function refreshStateText(hasData: boolean, isError: boolean): string | null {
  if (!isError) return null;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return hasData ? "Offline · saved data" : "Offline";
  }
  return hasData ? "Couldn't refresh" : "Unavailable";
}
