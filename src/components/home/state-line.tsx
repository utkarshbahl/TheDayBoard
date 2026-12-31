"use client";

// Small honest state line under a live card: refresh failures keep
// the old data visible and offer Retry (legacy dashboard-state).
export function StateLine({ text, onRetry }: { text: string | null; onRetry?: () => void }) {
  if (!text && !onRetry) return null;
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2 text-[0.70625rem] leading-[1.4] font-semibold text-cobalt-muted">
      {text}
      {onRetry ? (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRetry();
          }}
          className="font-bold text-cobalt-cta underline-offset-2 hover:underline"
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
