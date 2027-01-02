"use client";

// Academic dates (legacy dates.html + dates.js + upcoming-holidays.js):
// next-year calendar, one highest-priority type per day (vacation >
// holiday > exam > registration > academic), weekend dim grey circles,
// today/special days win, tooltip lists every entry that day,
// upcoming holidays + source PDFs.
import { ChevronDown, ExternalLink } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
// Alerts panel sits at the page foot: chunk loads after first paint.
const AlertsPanel = dynamic(
  () => import("@/components/dates/alerts-panel").then((m) => m.AlertsPanel),
  { ssr: false },
);
import { Annotate } from "@/components/ui/annotate";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

// FullCalendar chunk loads only when the Calendar view opens.
const DatesFullCalendar = dynamic(
  () => import("@/components/dates/full-calendar").then((m) => m.DatesFullCalendar),
  { ssr: false },
);
// Date field shell (Dialog) loads after first paint; placeholder is
// the same full-width secondary button so nothing shifts.
const DatePickerField = dynamic(
  () => import("@/components/ui/date-picker").then((m) => m.DatePickerField),
  {
    ssr: false,
    loading: () => (
      <Button type="button" variant="secondary" className="w-full justify-start" disabled>
        Pick a day to jump to
      </Button>
    ),
  },
);

import { ControlledTooltip } from "@/components/ui/tooltip";
import {
  formatIstIsoDayMonthYear,
  formatUtcDayMonthShort,
  formatUtcMonthLong,
  formatUtcWeekdayShort,
} from "@/lib/data/date-format";
import {
  ACADEMIC_CALENDAR,
  type AcademicDate,
  createDateMap,
  DATE_TYPE_LABELS,
  displayedCalendarYear,
  isoDate,
  listView,
  nextBreak,
  rowsForYear,
  sortByPriority,
  todayInIndia,
  todayTimeline,
  upcomingHolidays,
  upcomingLongWeekends,
  weekView,
} from "@/lib/data/dates";
import { useAcademicDates } from "@/lib/data/use-academics-dates";
import { cn } from "@/lib/utils";

// Legacy date-type fills, in Cobalt Ink tokens: break/holiday are the
// CTA fill with CTA ink; exam/registration/academic/other are CTA
// tints with an inset ring, strongest first.
const TYPE_CLASSES: Record<string, string> = {
  break: "bg-cobalt-cta text-cobalt-cta-ink font-extrabold",
  holiday: "bg-cobalt-cta text-cobalt-cta-ink font-extrabold",
  exam: "bg-cobalt-cta/30 shadow-[inset_0_0_0_var(--dimension-hairline)_var(--cobalt-cta)] font-extrabold",
  registration:
    "bg-cobalt-cta/20 shadow-[inset_0_0_0_var(--dimension-hairline)_var(--cobalt-cta)] font-extrabold",
  academic:
    "bg-cobalt-cta/20 shadow-[inset_0_0_0_var(--dimension-hairline)_var(--cobalt-cta)] font-extrabold",
  other: "bg-cobalt-cta/15 shadow-[inset_0_0_0_var(--dimension-hairline)_var(--cobalt-cta)] font-extrabold",
};
const LEGEND = [
  { label: "Vacation / holiday", className: "bg-cobalt-cta" },
  {
    label: "Exam",
    className: "bg-cobalt-cta/30 shadow-[inset_0_0_0_var(--dimension-hairline)_var(--cobalt-cta)]",
  },
  {
    label: "Academic / registration",
    className: "bg-cobalt-cta/20 shadow-[inset_0_0_0_var(--dimension-hairline)_var(--cobalt-cta)]",
  },
  {
    label: "Weekend",
    className: "bg-[var(--date-weekend-fill)]",
  },
] as const;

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
  const accessibleDate = `${formatUtcWeekdayShort(date)}, ${formatUtcDayMonthShort(date)}`;
  const descriptions = events.map((event, index) => {
    const label = DATE_TYPE_LABELS[event.date_type] || DATE_TYPE_LABELS.other;
    const text = event.details ? `${event.title}: ${event.details}` : event.title;
    return index === 0 ? `${label} — ${text}` : `Also ${label.toLowerCase()} — ${text}`;
  });

  const className = cn(
    "grid aspect-square w-full place-items-center rounded-full text-[length:var(--type-day)] font-medium max700:text-xs",
    // Special day wins over weekend; today ring wins over both.
    primary
      ? key === todayKey
        ? (TYPE_CLASSES[primary.date_type] ?? TYPE_CLASSES.other).replace(/shadow-\[[^\]]+\]\s?/, "")
        : (TYPE_CLASSES[primary.date_type] ?? TYPE_CLASSES.other)
      : weekend && "bg-[var(--date-weekend-fill)] text-cobalt-text",
    key === todayKey && "font-extrabold shadow-[inset_0_0_0_var(--dimension-hairline-lg)_var(--cobalt-cta)]",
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
    <ControlledTooltip
      open={pinned || hovered}
      onOpenChange={setHovered}
      content={descriptions.join("\n")}
      contentClassName="max-w-[var(--popover-width)] rounded-[var(--radius-inner)] whitespace-pre-line"
    >
        <button
          type="button"
          className={cn(
            className,
            "cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cobalt-cta",
          )}
          data-date-day={key}
          aria-label={`${accessibleDate}: ${descriptions.join("; ")}`}
          onClick={() => {
            if (pinned) setHovered(false);
            onPin(pinned ? null : key);
          }}
        >
          {day}
        </button>
    </ControlledTooltip>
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
      <CardContent className="p-2 max700:p-1">
        <h2 className="mt-1 mb-2 ml-2 text-[length:var(--type-day)] font-extrabold tracking-tight">
          {formatUtcMonthLong(first)}
        </h2>
        <div className="grid grid-cols-7 gap-[var(--date-grid-gap)]">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, index) => (
            <span
              key={label}
              className="grid min-h-5 place-items-center text-[length:var(--type-micro)] font-extrabold text-cobalt-muted uppercase max700:min-h-4.5"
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
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [view, setView] = useState<"month" | "week" | "list" | "calendar">("month");
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const year = displayedCalendarYear();
  const rows = datesQuery.data ?? [];
  const yearRows = useMemo(() => rowsForYear(rows, year), [rows, year]);
  const dateMap = useMemo(() => createDateMap(yearRows, year), [yearRows, year]);
  const holidays = useMemo(() => upcomingHolidays(rows, todayInIndia()), [rows]);
  const upcomingBreak = useMemo(() => nextBreak(rows, todayInIndia()), [rows]);
  const longWeekends = useMemo(() => upcomingLongWeekends(rows, todayInIndia()), [rows]);
  const todayKey = todayInIndia();
  const week = useMemo(() => weekView(rows, todayKey), [rows, todayKey]);
  const list = useMemo(() => listView(rows, todayKey), [rows, todayKey]);
  const todayEvents = useMemo(() => todayTimeline(rows, todayKey), [rows, todayKey]);

  const dataYears = [...new Set(rows.map((item) => Number(item.starts_on.slice(0, 4))))].sort(
    (a, b) => a - b,
  );
  // Legacy note: load failure, or no rows for the displayed year.
  const showNote =
    (datesQuery.isError && datesQuery.data === undefined) ||
    (datesQuery.data !== undefined && yearRows.length === 0);

  // Legacy: tapping elsewhere or Escape closes the pinned tooltip.
  useEffect(() => {
    if (!pinnedKey) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest("button[data-date-day]")) {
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
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <p className="kicker">Holidays &amp; academic dates</p>
        <h1 className="mt-1 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Plan your <Annotate>year</Annotate>
        </h1>
        <p className="mt-1 max-w-[var(--measure-copy)] text-[length:var(--type-body)] leading-relaxed font-medium text-cobalt-muted">
          Holidays, institute breaks and academic dates across the year. Each colored day marks a holiday or
          other institute date. If dates overlap, only the highest priority one is shown: vacation, then
          holiday, then exam, then registration and other academic dates.
        </p>
      </header>

      <Card className="glass" aria-label="Today timeline">
        <CardContent className="grid gap-2">
          <p className="kicker">Today · {formatIstIsoDayMonthYear(todayKey)}</p>
          {todayEvents.length ? (
            <ol className="grid gap-1.5">
              {todayEvents.map((event) => (
                <li
                  key={`${event.title}-${event.starts_on}`}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"
                >
                  <span
                    className={cn(
                      "size-2.25 shrink-0 rounded-full",
                      TYPE_CLASSES[event.date_type] ?? TYPE_CLASSES.other,
                    )}
                    aria-hidden
                  />
                  <strong className="font-bold">{event.title}</strong>
                  <span className="text-[length:var(--type-small)] text-cobalt-muted">
                    {DATE_TYPE_LABELS[event.date_type] ?? DATE_TYPE_LABELS.other}
                    {event.ends_on && event.ends_on !== event.starts_on
                      ? ` · until ${formatIstIsoDayMonthYear(event.ends_on)}`
                      : ""}
                    {event.details ? ` · ${event.details}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="font-medium text-cobalt-muted">Nothing on the academic calendar today.</p>
          )}
        </CardContent>
      </Card>

      <fieldset className="m-0 grid min-w-0 grid-cols-4 gap-1.5 border-0 p-0" aria-label="Calendar view">
        {(["month", "week", "list", "calendar"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            variant={view === option ? "primary" : "secondary"}
            aria-pressed={view === option}
            className={cn("w-full capitalize", view === option && "pill-active")}
            onClick={() => setView(option)}
          >
            {option}
          </Button>
        ))}
      </fieldset>

      <div className="grid max-w-sm gap-1.5">
        <span className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
          Jump to a date
        </span>
        <DatePickerField
          label="Jump to a date"
          value={focusDate ?? ""}
          placeholder="Pick a day to jump to"
          onChange={(iso) => {
            setFocusDate(iso || null);
            if (iso) setView("calendar");
          }}
        />
      </div>

      {upcomingBreak || longWeekends.length ? (
        <section aria-label="Break countdown and long weekends" className="grid gap-3 medium:grid-cols-2">
          {upcomingBreak ? (
            <Card className="glass">
              <CardContent className="grid gap-1" aria-live="polite">
                <p className="kicker">Next break</p>
                <strong className="text-2xl font-extrabold tracking-tight">
                  {upcomingBreak.daysAway === 0
                    ? `${upcomingBreak.title} is on now`
                    : `${upcomingBreak.title} in ${upcomingBreak.daysAway} day${upcomingBreak.daysAway === 1 ? "" : "s"}`}
                </strong>
                <span className="font-medium text-cobalt-muted">
                  {formatIstIsoDayMonthYear(upcomingBreak.startsOn)}
                  {upcomingBreak.endsOn !== upcomingBreak.startsOn
                    ? ` – ${formatIstIsoDayMonthYear(upcomingBreak.endsOn)}`
                    : ""}
                </span>
              </CardContent>
            </Card>
          ) : null}
          {longWeekends.length ? (
            <Card className="glass">
              <CardContent className="grid gap-2">
                <p className="kicker">Long weekends</p>
                <ul className="grid gap-1.5">
                  {longWeekends.map((weekend) => (
                    <li
                      key={`${weekend.startsOn}-${weekend.title}`}
                      className="flex items-baseline justify-between gap-x-3 gap-y-0.5"
                    >
                      <strong className="font-bold">{weekend.title}</strong>
                      <span className="ml-auto shrink-0 text-right text-[length:var(--type-caption)] font-semibold whitespace-nowrap text-cobalt-muted tabular-nums">
                        {formatIstIsoDayMonthYear(weekend.startsOn)} –{" "}
                        {formatIstIsoDayMonthYear(weekend.endsOn)} · {weekend.days} days off
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </section>
      ) : null}

      <fieldset className="m-0 flex w-full min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-0 p-0">
        <legend className="sr-only">Calendar key</legend>
        {LEGEND.map((item) => (
          <span
            key={item.label}
            className="flex items-center gap-1.5 text-xs font-semibold text-cobalt-muted"
          >
            <i aria-hidden className={cn("size-2.25 rounded-full", item.className)} />
            {item.label}
          </span>
        ))}
      </fieldset>

      <p className="text-xs font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted">
        {year}
      </p>

      {showNote ? (
        <p className="glass rounded-[var(--radius-inner)] p-4 text-[length:var(--type-body)] leading-relaxed font-medium text-cobalt-muted">
          {datesQuery.isError && datesQuery.data === undefined
            ? "Academic dates could not be loaded right now. Try again in a bit."
            : `No dates for ${year} have been added yet. The calendar will fill in when ${year} dates are added.${
                dataYears.length ? ` Current data covers ${dataYears.join(", ")}.` : ""
              }`}
        </p>
      ) : null}

      {view === "calendar" ? (
        <DatesFullCalendar rows={rows} focusDate={focusDate} />
      ) : view === "week" ? (
        <section aria-label="This week" className="grid grid-cols-1 gap-2 min701:grid-cols-7">
          {week.map((day) => (
            <Card key={day.iso} className={cn("glass", day.isToday && "border-cobalt-cta/60")}>
              <CardContent className="grid gap-1.5 p-3">
                <p className="text-[length:var(--type-caption)] font-extrabold tracking-widest text-cobalt-muted uppercase">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day.weekday]}
                  {day.isToday ? " · Today" : ""}
                </p>
                <strong className="text-xl font-extrabold tabular-nums">
                  {Number(day.iso.slice(8, 10))}
                </strong>
                {day.events.length ? (
                  day.events.map((event) => (
                    <span
                      key={`${event.title}-${event.starts_on}`}
                      className="text-[length:var(--type-small)] font-semibold"
                    >
                      {event.title}
                    </span>
                  ))
                ) : (
                  <span className="text-[length:var(--type-small)] text-cobalt-muted">—</span>
                )}
              </CardContent>
            </Card>
          ))}
        </section>
      ) : view === "list" ? (
        <section aria-label="Upcoming dates list">
          <Card className="glass">
            <CardContent className="grid gap-1 p-2">
              {list.length ? (
                list.map((entry) => (
                  <div
                    key={`${entry.title}-${entry.starts_on}`}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-[var(--radius-inner)] px-3 py-2.5"
                  >
                    <time
                      dateTime={entry.starts_on}
                      className="w-28 shrink-0 font-mono text-[length:var(--type-caption)] font-bold text-cobalt-cta tabular-nums"
                    >
                      {formatIstIsoDayMonthYear(entry.starts_on)}
                    </time>
                    <strong className="min-w-0 flex-1 font-bold">{entry.title}</strong>
                    <span className="text-[length:var(--type-small)] font-semibold text-cobalt-muted">
                      {entry.ongoing
                        ? "On now"
                        : entry.daysAway === 1
                          ? "Tomorrow"
                          : `In ${entry.daysAway} days`}
                    </span>
                  </div>
                ))
              ) : (
                <p className="p-3 font-medium text-cobalt-muted">No upcoming dates have been added yet.</p>
              )}
            </CardContent>
          </Card>
        </section>
      ) : (
        <section
          aria-label="Year calendar"
          aria-live="polite"
          aria-busy={datesQuery.isPending}
          className="grid grid-cols-1 gap-2 min361:grid-cols-2 min701:grid-cols-3 min1001:grid-cols-4"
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
      )}

      <AlertsPanel kind="dates" />

      <section aria-labelledby="calendarTitle" className="flex flex-col gap-4">
        <Card className="glass">
          <CardContent className="flex flex-col gap-6 wide:flex-row wide:items-stretch">
            <div className="flex min-w-0 flex-1 flex-col gap-4">
              <div>
                <p className="kicker">Important dates</p>
                <h2 id="calendarTitle" className="mt-1 text-2xl font-extrabold tracking-tight">
                  {ACADEMIC_CALENDAR.label}
                </h2>
                <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">
                  Key dates from the official calendar. Check the source document for the complete schedule.
                </p>
              </div>
              <div className="grid gap-2.5 compact:grid-cols-3">
                {ACADEMIC_CALENDAR.terms.map(([label, range, detail]) => (
                  <div
                    key={label}
                    className="rounded-[var(--radius-inner)] border border-border bg-cobalt-inner p-3"
                  >
                    <span className="block text-[length:var(--type-caption)] font-extrabold tracking-widest text-cobalt-muted uppercase">
                      {label}
                    </span>
                    <strong className="mt-1 block text-[length:var(--type-body)] font-extrabold">
                      {range}
                    </strong>
                    <small className="mt-0.5 block text-[length:var(--type-small)] font-medium text-cobalt-muted">
                      {detail}
                    </small>
                  </div>
                ))}
              </div>
              <details className="group mt-2 border-t border-border pt-5">
                <summary className="flex min-h-[var(--row-min-height)] cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="kicker">Holidays</span>
                    <span className="mt-0.5 block text-lg font-extrabold tracking-tight">
                      Upcoming institute holidays
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-sm font-bold text-cobalt-muted">
                    <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                  </span>
                </summary>
                <ul aria-live="polite" className="mt-3 grid gap-2 medium:grid-cols-2">
                  {holidays.length ? (
                    holidays.map((holiday) => (
                      <li
                        key={`${holiday.date}-${holiday.name}`}
                        className="flex min-h-13.5 items-center gap-2.5 rounded-[var(--radius-inner)] border border-border px-2.75 py-2.25"
                      >
                        <time
                          dateTime={holiday.date}
                          className="w-16.5 shrink-0 font-mono text-[length:var(--type-caption)] font-bold whitespace-nowrap text-cobalt-cta tabular-nums max700:w-18.75"
                        >
                          {formatIstIsoDayMonthYear(holiday.date)}
                        </time>
                        <span className="min-w-0">
                          <strong className="block text-[length:var(--type-body)] font-bold">
                            {holiday.name}
                          </strong>
                          {holiday.note ? (
                            <small className="text-[length:var(--type-small)] font-medium text-cobalt-muted">
                              {holiday.note}
                            </small>
                          ) : null}
                        </span>
                      </li>
                    ))
                  ) : datesQuery.data === undefined && !datesQuery.isError ? null : (
                    <li className="py-3 text-[length:var(--type-body)] font-medium text-cobalt-muted medium:col-span-2">
                      The holiday list will appear here when dates are added to the academic calendar.
                    </li>
                  )}
                </ul>
              </details>
            </div>
            <div className="flex flex-wrap gap-2 wide:flex-col wide:self-stretch">
              <Button asChild variant="secondary" className="flex-1">
                <a href={ACADEMIC_CALENDAR.calendarPdfUrl} target="_blank" rel="noopener noreferrer">
                  Academic calendar
                  <ExternalLink aria-hidden />
                </a>
              </Button>
              <Button asChild variant="secondary" className="flex-1">
                <a href={ACADEMIC_CALENDAR.holidayPdfUrl} target="_blank" rel="noopener noreferrer">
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
