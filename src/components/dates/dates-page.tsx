"use client";

// Academic dates (legacy dates.html + dates.js + upcoming-holidays.js):
// next-year calendar, one highest-priority type per day (vacation >
// holiday > exam > registration > academic), weekend dim grey circles,
// today/special days win, tooltip lists every entry that day, .ics
// download behind its Admin toggle, upcoming holidays + source PDFs.
import { CalendarPlus, ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  type AcademicDate,
  CALENDAR_DOWNLOAD,
  createDateMap,
  DATE_TYPE_LABELS,
  displayedCalendarYear,
  downloadCalendarIcs,
  isoDate,
  rowsForYear,
  sortByPriority,
  summarizeYear,
  todayInIndia,
  upcomingHolidays,
} from "@/lib/data/dates";
import { useAcademicDates, useCalendarDownloadEnabled } from "@/lib/data/use-academics-dates";
import { cn } from "@/lib/utils";

// Legacy date-type fills, in Cobalt Ink tokens: break/holiday are the
// CTA fill with CTA ink; exam/registration/academic/other are CTA
// tints with an inset ring, strongest first.
const TYPE_CLASSES: Record<string, string> = {
  break: "bg-cobalt-cta text-cobalt-cta-ink font-extrabold",
  holiday: "bg-cobalt-cta text-cobalt-cta-ink font-extrabold",
  exam: "bg-cobalt-cta/30 shadow-[inset_0_0_0_1px_var(--cobalt-cta)] font-extrabold",
  registration: "bg-cobalt-cta/25 shadow-[inset_0_0_0_1px_var(--cobalt-cta)] font-extrabold",
  academic: "bg-cobalt-cta/20 shadow-[inset_0_0_0_1px_var(--cobalt-cta)] font-extrabold",
  other: "bg-cobalt-cta/15 shadow-[inset_0_0_0_1px_var(--cobalt-cta)] font-extrabold",
};
const LEGEND = [
  { label: "Vacation / break", className: "bg-cobalt-cta" },
  { label: "Holiday", className: "bg-cobalt-cta" },
  { label: "Exam", className: "bg-cobalt-cta/30 shadow-[inset_0_0_0_1px_var(--cobalt-cta)]" },
  {
    label: "Academic / registration",
    className: "bg-cobalt-cta/20 shadow-[inset_0_0_0_1px_var(--cobalt-cta)]",
  },
  {
    label: "Weekend",
    className: "bg-[color-mix(in_srgb,var(--cobalt-muted)_24%,transparent)]",
  },
] as const;

const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekdayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const holidayLabel = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function DayCell({
  year,
  month,
  day,
  events,
  todayKey,
  pinned,
  onPin,
}: {
  year: number;
  month: number;
  day: number;
  events: AcademicDate[];
  todayKey: string;
  pinned: boolean;
  onPin: (key: string | null) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const date = new Date(Date.UTC(year, month, day));
  const key = isoDate(date);
  const primary = events[0] ?? null;
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
  const accessibleDate = `${weekdayLabel.format(date)}, ${dateLabel.format(date)}`;
  const descriptions = events.map((event, index) => {
    const label = DATE_TYPE_LABELS[event.date_type] || DATE_TYPE_LABELS.other;
    const text = event.details ? `${event.title}: ${event.details}` : event.title;
    return index === 0 ? `${label} — ${text}` : `Also ${label.toLowerCase()} — ${text}`;
  });

  const className = cn(
    "grid aspect-square w-full place-items-center rounded-full text-[13px] font-semibold max-[700px]:text-xs",
    // Special day wins over weekend; today ring wins over both.
    primary
      ? (TYPE_CLASSES[primary.date_type] ?? TYPE_CLASSES.other)
      : weekend && "bg-[color-mix(in_srgb,var(--cobalt-muted)_24%,transparent)] text-cobalt-text",
    key === todayKey && "font-extrabold shadow-[inset_0_0_0_2px_var(--cobalt-cta)]",
  );

  if (!events.length) {
    return (
      <span className={className}>
        <span className="sr-only">{accessibleDate}</span>
        <span aria-hidden>{day}</span>
      </span>
    );
  }
  return (
    <Tooltip open={pinned || hovered} onOpenChange={setHovered}>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            className,
            "cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cobalt-cta",
          )}
          aria-label={`${accessibleDate}: ${descriptions.join("; ")}`}
          onClick={() => onPin(pinned ? null : key)}
        >
          {day}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(320px,calc(100vw-24px))] rounded-[var(--radius-inner)] whitespace-pre-line">
        {descriptions.join("\n")}
      </TooltipContent>
    </Tooltip>
  );
}

function MonthGrid({
  year,
  month,
  dateMap,
  todayKey,
  pinnedKey,
  onPin,
}: {
  year: number;
  month: number;
  dateMap: Map<string, AcademicDate[]>;
  todayKey: string;
  pinnedKey: string | null;
  onPin: (key: string | null) => void;
}) {
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const offset = first.getUTCDay();
  // Pad to six full weeks so every month box is the same height.
  const blanks = Array.from({ length: 42 - offset - days }, (_, index) => index);
  return (
    <Card className="glass h-full">
      <CardContent className="p-2.5 max-[700px]:p-1.5">
        <h2 className="mt-1 mb-2 ml-2 text-sm font-extrabold tracking-tight">{monthLabel.format(first)}</h2>
        <div className="grid grid-cols-7 gap-1">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, index) => (
            <span
              key={label}
              className="grid min-h-5 place-items-center text-[9px] font-extrabold text-cobalt-muted uppercase"
            >
              <span className="sr-only">
                {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][index]}
              </span>
              <span aria-hidden>{label}</span>
            </span>
          ))}
          {Array.from({ length: offset }, (_, index) => offset - index).map((blank) => (
            <span key={`lead-${year}-${month}-${blank}`} aria-hidden className="aspect-square" />
          ))}
          {Array.from({ length: days }, (_, index) => {
            const day = index + 1;
            const key = isoDate(new Date(Date.UTC(year, month, day)));
            return (
              <DayCell
                key={key}
                year={year}
                month={month}
                day={day}
                events={sortByPriority(dateMap.get(key) ?? [])}
                todayKey={todayKey}
                pinned={pinnedKey === key}
                onPin={onPin}
              />
            );
          })}
          {blanks.map((blank) => (
            <span key={`trail-${year}-${month}-${days + blank + 1}`} aria-hidden className="aspect-square" />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function DatesPage() {
  const datesQuery = useAcademicDates();
  const downloadEnabled = useCalendarDownloadEnabled();
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [downloadLabel, setDownloadLabel] = useState<string>(CALENDAR_DOWNLOAD.buttonLabel);
  const year = displayedCalendarYear();
  const rows = datesQuery.data ?? [];
  const yearRows = useMemo(() => rowsForYear(rows, year), [rows, year]);
  const dateMap = useMemo(() => createDateMap(yearRows, year), [yearRows, year]);
  const summary = useMemo(() => summarizeYear(dateMap), [dateMap]);
  const holidays = useMemo(() => upcomingHolidays(rows, todayInIndia()), [rows]);
  const holidaySummary = useMemo(() => {
    if (!holidays.length) return "No upcoming holidays";
    const grouped = new Map<string, number>();
    for (const holiday of holidays) {
      const holidayYear = holiday.date.slice(0, 4);
      grouped.set(holidayYear, (grouped.get(holidayYear) ?? 0) + 1);
    }
    return [...grouped.entries()].map(([y, count]) => `${count} in ${y}`).join(" · ");
  }, [holidays]);

  const loadError = datesQuery.isError && !datesQuery.data;
  const dataYears = [...new Set(rows.map((item) => Number(item.starts_on.slice(0, 4))))].sort(
    (a, b) => a - b,
  );
  const showNote = loadError || (datesQuery.data !== undefined && yearRows.length === 0);

  const onDownload = () => {
    const ok = downloadCalendarIcs(yearRows, year);
    setDownloadLabel(ok ? CALENDAR_DOWNLOAD.doneLabel : CALENDAR_DOWNLOAD.failedLabel);
    setTimeout(() => setDownloadLabel(CALENDAR_DOWNLOAD.buttonLabel), CALENDAR_DOWNLOAD.feedbackMs);
  };

  // Legacy: tapping elsewhere or Escape closes the pinned tooltip.
  useEffect(() => {
    if (!pinnedKey) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest("button[aria-label*=':']")) {
        setPinnedKey(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPinnedKey(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pinnedKey]);

  return (
    <section className="wrap flex w-full flex-col gap-4 py-6 sm:py-8">
      <header>
        <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
          Holidays &amp; academic dates
        </p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Plan your year</h1>
        <p className="mt-1 max-w-[60ch] text-[15px] leading-relaxed font-medium text-cobalt-muted">
          Holidays, institute breaks and academic dates across the year. Each colored day marks a holiday or
          other institute date. If dates overlap, only the highest priority one is shown: vacation, then
          holiday, then exam, then registration and other academic dates.
        </p>
      </header>

      <fieldset className="m-0 flex w-full min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-0 p-0">
        <legend className="sr-only">Calendar key</legend>
        {LEGEND.map((item) => (
          <span
            key={item.label}
            className="flex items-center gap-1.5 text-sm font-semibold text-cobalt-muted"
          >
            <i aria-hidden className={cn("size-2.5 rounded-full", item.className)} />
            {item.label}
          </span>
        ))}
      </fieldset>

      <p className="text-xs font-extrabold tracking-widest text-cobalt-muted">{year}</p>

      <div className="grid grid-cols-3 gap-2.5" aria-live="polite">
        {(
          [
            ["Vacation / break days", summary.breaks],
            ["Holiday days", summary.holidays],
            ["Academic days", summary.academic],
          ] as const
        ).map(([label, count]) => (
          <Card key={label} className="glass">
            <CardContent className="p-4">
              <span className="block text-[10px] font-extrabold tracking-widest text-cobalt-muted uppercase">
                {label}
              </span>
              <strong className="mt-1 block text-2xl font-extrabold tracking-tight tabular-nums">
                {count}
              </strong>
            </CardContent>
          </Card>
        ))}
      </div>

      {showNote ? (
        <p className="rounded-[var(--radius-inner)] border border-border p-4 text-[15px] leading-relaxed font-medium text-cobalt-muted">
          {loadError
            ? "Academic dates could not be loaded. An administrator may need to apply the academic dates migration."
            : `No dates for ${year} have been added yet. The calendar will fill in when ${year} dates are added in Admin.${
                dataYears.length ? ` Current data covers ${dataYears.join(", ")}.` : ""
              }`}
        </p>
      ) : null}
      {datesQuery.isError && datesQuery.data ? (
        <p className="text-sm font-semibold text-cobalt-muted">
          Showing the last saved dates; live updates could not be loaded.{" "}
          <button
            type="button"
            onClick={() => void datesQuery.refetch()}
            className="font-bold text-cobalt-cta underline-offset-2 hover:underline"
          >
            Retry
          </button>
        </p>
      ) : null}

      {downloadEnabled.data !== false && yearRows.length ? (
        <div>
          <Button type="button" className="w-full sm:w-auto" onClick={onDownload}>
            <CalendarPlus aria-hidden />
            {downloadLabel}
          </Button>
        </div>
      ) : null}

      <section
        aria-label="Year calendar"
        aria-live="polite"
        aria-busy={datesQuery.isPending}
        className="grid grid-cols-1 gap-2.5 min-[361px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      >
        {Array.from({ length: 12 }, (_, month) => month).map((month) => (
          <MonthGrid
            key={`${year}-${month}`}
            year={year}
            month={month}
            dateMap={dateMap}
            todayKey={todayInIndia()}
            pinnedKey={pinnedKey}
            onPin={setPinnedKey}
          />
        ))}
      </section>

      <section aria-labelledby="calendarTitle" className="flex flex-col gap-4">
        <Card className="glass">
          <CardContent className="flex flex-col gap-4 p-5 sm:p-6">
            <div>
              <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
                Important dates
              </p>
              <h2 id="calendarTitle" className="mt-1 text-2xl font-extrabold tracking-tight">
                Academic calendar 2026–27
              </h2>
              <p className="mt-1 text-[15px] font-medium text-cobalt-muted">
                Key dates from the official calendar. Check the source document for the complete schedule.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ["Odd semester", "Aug 10–Dec 15, 2026", "Classes begin Aug 10 · end-term exams Dec 4–15"],
                  ["Even semester", "Jan 4–May 19, 2027", "Classes begin Jan 4 · end-term exams May 6–19"],
                  ["Summer term", "May 31–Jul 16, 2027", "Student vacation begins May 20"],
                ] as const
              ).map(([label, range, detail]) => (
                <div
                  key={label}
                  className="rounded-[var(--radius-inner)] border border-border bg-cobalt-inner p-4"
                >
                  <span className="block text-[10px] font-extrabold tracking-widest text-cobalt-muted uppercase">
                    {label}
                  </span>
                  <strong className="mt-1 block text-[15px] font-extrabold">{range}</strong>
                  <small className="mt-0.5 block text-[13px] font-medium text-cobalt-muted">{detail}</small>
                </div>
              ))}
            </div>
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                <span>
                  <span className="block text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
                    Holidays
                  </span>
                  <span className="mt-0.5 block text-lg font-extrabold tracking-tight">
                    Upcoming institute holidays
                  </span>
                </span>
                <span className="flex items-center gap-2 text-sm font-bold text-cobalt-muted">
                  {holidaySummary}
                  <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                </span>
              </summary>
              <ul aria-live="polite" className="mt-3 flex flex-col divide-y divide-border">
                {holidays.length ? (
                  holidays.map((holiday) => (
                    <li key={`${holiday.date}-${holiday.name}`} className="flex items-baseline gap-4 py-3">
                      <time
                        dateTime={holiday.date}
                        className="w-28 shrink-0 text-sm font-bold whitespace-nowrap tabular-nums"
                      >
                        {holidayLabel.format(new Date(`${holiday.date}T12:00:00+05:30`))}
                      </time>
                      <span className="min-w-0">
                        <strong className="block text-[15px] font-bold">{holiday.name}</strong>
                        {holiday.note ? (
                          <small className="text-[13px] font-medium text-cobalt-muted">{holiday.note}</small>
                        ) : null}
                      </span>
                    </li>
                  ))
                ) : (
                  <li className="py-3 text-[15px] font-medium text-cobalt-muted">
                    The holiday list will appear here when dates are added to the academic calendar.
                  </li>
                )}
              </ul>
            </details>
            <div className="flex flex-wrap gap-3">
              <Button asChild variant="secondary" className="flex-1 sm:flex-none">
                <a
                  href="https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Academic calendar
                  <ExternalLink aria-hidden />
                </a>
              </Button>
              <Button asChild variant="secondary" className="flex-1 sm:flex-none">
                <a
                  href="https://lnmiit.ac.in/uploaded_files/List-of-Holiday-2026.pdf"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Holiday calendar
                  <ExternalLink aria-hidden />
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    </section>
  );
}
