"use client";

// Reported grade cutoffs (legacy grade-tracker.js): minimum reported
// marks per subject/grade from anonymous aggregate summaries, live
// via the server proxy, last saved summaries shown while connecting.
import { Card, CardContent } from "@/components/ui/card";
import { GRADE_SUBJECTS, GRADES } from "@/lib/data/academics";
import { useGradeCutoffs } from "@/lib/data/use-academics-dates";
import { cn } from "@/lib/utils";

export function GradeTracker() {
  const cutoffs = useGradeCutoffs();
  const summaries = cutoffs.data?.summaries ?? {};
  const timestamp = cutoffs.data?.timestamp ?? null;
  const hasSaved = Object.keys(summaries).length > 0;

  const status = cutoffs.isError
    ? typeof navigator !== "undefined" && !navigator.onLine
      ? hasSaved
        ? "Offline. Showing the last saved grade summaries."
        : "Offline. No saved grade summaries are available on this device."
      : "Live updates are unavailable. Showing the last saved summaries, if available."
    : cutoffs.data && cutoffs.dataUpdatedAt > 0
      ? timestamp
        ? "Live updates connected. New aggregate reports will appear automatically."
        : "Live updates connected. Waiting for the first aggregate reports."
      : hasSaved
        ? "Showing saved summaries while live updates connect."
        : "Connecting to live grade reports…";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
          Community reports
        </p>
        <h2 className="mt-1 text-2xl font-extrabold tracking-tight">Reported grade cutoffs</h2>
        <p className="mt-1 text-[15px] font-medium text-cobalt-muted">
          Minimum reported marks for each grade, updated live as new reports are added.
        </p>
      </div>
      <p role="status" aria-live="polite" className="text-sm font-semibold text-cobalt-muted">
        {status}
      </p>
      <Card className="glass overflow-hidden">
        <CardContent className="p-0">
          <table className="w-full border-collapse text-sm max-[700px]:text-xs">
            <caption className="sr-only">Minimum reported marks by subject and grade</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="px-2 py-3 font-extrabold break-words sm:px-4">
                  Subject
                </th>
                {GRADES.map((grade) => (
                  <th key={grade} scope="col" className="px-1 py-3 text-right font-extrabold sm:px-3">
                    {grade}
                  </th>
                ))}
                <th scope="col" className="px-2 py-3 text-right font-extrabold sm:px-4">
                  Passing
                </th>
              </tr>
            </thead>
            <tbody>
              {GRADE_SUBJECTS.map(({ id, label }) => {
                const summary = summaries[id] ?? {};
                return (
                  <tr key={id} className="border-b border-border last:border-0">
                    <th scope="row" className="px-2 py-3 text-left font-extrabold break-words sm:px-4">
                      {label}
                    </th>
                    {GRADES.map((grade) => (
                      <td
                        key={grade}
                        className={cn(
                          "px-1 py-3 text-right font-semibold tabular-nums sm:px-3",
                          summary[grade] === undefined && "text-cobalt-muted",
                        )}
                      >
                        {summary[grade] ?? "—"}
                      </td>
                    ))}
                    <td className="px-2 py-3 text-right font-semibold tabular-nums sm:px-4">
                      {summary.D ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-sm leading-relaxed font-medium text-cobalt-muted">
        Each value is the lowest mark reported for that grade, so it is only an estimate. Only anonymous
        aggregate summaries are read; individual reports are never shown.{" "}
        <a
          href="https://grade-tracker-xi.vercel.app/view"
          target="_blank"
          rel="noopener noreferrer"
          className="font-bold text-cobalt-cta underline-offset-2 hover:underline"
        >
          Source project
        </a>
        .
      </p>
      <p className="text-sm font-semibold text-cobalt-muted">
        Last updated:{" "}
        <time dateTime={timestamp ? new Date(timestamp).toISOString() : undefined}>
          {timestamp
            ? new Date(timestamp).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })
            : "—"}
        </time>
      </p>
    </div>
  );
}
