"use client";

// Reported grade cutoffs (legacy grade-tracker.js): minimum reported
// marks per subject/grade from anonymous aggregate summaries, live
// via the server proxy, last saved summaries shown while connecting.
import { useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { type DataColumn, dataColumnHelper, useDataTable } from "@/components/ui/data-table";
import { SITE } from "@/lib/config/site";
import { GRADE_SUBJECTS, GRADES, type Grade } from "@/lib/data/academics";
import { useGradeCutoffs } from "@/lib/data/use-academics-dates";
import { cn } from "@/lib/utils";

// D is shown once, as Passing; F has no minimum reported mark.
const DISPLAY_GRADES = GRADES.filter((grade) => grade !== "D" && grade !== "F");

export function GradeTracker() {
  const cutoffs = useGradeCutoffs();
  const summaries = cutoffs.data?.summaries ?? {};
  const timestamp = cutoffs.data?.timestamp ?? null;
  const hasSaved = Object.keys(summaries).length > 0;
  type GradeRow = (typeof GRADE_SUBJECTS)[number];
  const gradeColumns = useMemo<DataColumn<GradeRow>[]>(() => {
    const helper = dataColumnHelper<GradeRow>();
    return helper.columns([
      helper.accessor((subject) => subject.label, { id: "subject", header: "Subject" }),
      ...DISPLAY_GRADES.map((grade: Grade) =>
        helper.accessor((subject) => summaries[subject.id]?.[grade], { id: grade, header: grade }),
      ),
      helper.accessor((subject) => summaries[subject.id]?.D, { id: "passing", header: "Passing" }),
    ]);
  }, [summaries]);
  const gradeTable = useDataTable({ data: [...GRADE_SUBJECTS], columns: gradeColumns });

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
    <Card className="glass">
      <CardContent className="flex flex-col gap-4 p-5 compact:p-6">
        <div>
          <p className="kicker">Community reports</p>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight">Reported grade cutoffs</h2>
          <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">
            Minimum reported marks for each grade, updated live as new reports are added.
          </p>
        </div>
        <p role="status" aria-live="polite" className="text-sm font-semibold text-cobalt-muted">
          {status}
        </p>
        <div className="overflow-x-auto rounded-[var(--radius-inner)] border border-border bg-[var(--glass-fill)]">
          <table className="w-full min-w-[var(--dimension-content)] border-collapse text-sm">
            <caption className="sr-only">Minimum reported marks by subject and grade</caption>
            <thead>
              {gradeTable.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="border-b border-border text-left">
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      scope="col"
                      className={
                        header.column.id === "subject"
                          ? "px-2 py-3 font-extrabold break-words compact:px-4"
                          : header.column.id === "passing"
                            ? "px-2 py-3 text-right font-extrabold compact:px-4"
                            : "px-1 py-3 text-right font-extrabold compact:px-3"
                      }
                    >
                      {String(header.column.columnDef.header ?? "")}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {gradeTable.getRowModel().rows.map(({ original: { id, label } }) => {
                const summary = summaries[id] ?? {};
                return (
                  <tr key={id} className="border-b border-border last:border-0">
                    <th
                      scope="row"
                      className="bg-cobalt-inner px-2 py-3 text-left font-extrabold break-words compact:px-4"
                    >
                      {label}
                    </th>
                    {DISPLAY_GRADES.map((grade) => (
                      <td
                        key={grade}
                        className={cn(
                          "px-1 py-3 text-right font-semibold tabular-nums compact:px-3",
                          summary[grade] === undefined && "text-cobalt-muted",
                        )}
                      >
                        {summary[grade] ?? "—"}
                      </td>
                    ))}
                    <td className="px-2 py-3 text-right font-semibold tabular-nums compact:px-4">
                      {summary.D ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm leading-relaxed font-medium text-cobalt-muted">
          Each value is the lowest mark reported for that grade, so it is only an estimate. Only anonymous
          aggregate summaries are read; individual reports are never shown.{" "}
          <a
            href={SITE.gradeTrackerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-extrabold text-cobalt-text underline-offset-2 hover:underline"
          >
            Source project
          </a>
          .
        </p>
      </CardContent>
    </Card>
  );
}
