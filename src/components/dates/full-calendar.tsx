"use client";

/**
 * FullCalendar month/week timetable over the same academic-dates
 * data as the year grid (enhances Dates, no second data source, no
 * add-to-calendar). This whole module is a lazy chunk: FullCalendar
 * loads only when the Calendar view is opened. Current month/week
 * by default, full width, Cobalt tokens via globals.css overrides.
 */
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { AcademicDate } from "@/lib/data/dates";
import { DATE_TYPE_LABELS } from "@/lib/data/dates";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import "./full-calendar.css";

export function DatesFullCalendar({
  rows,
  focusDate,
}: {
  rows: readonly AcademicDate[];
  /** ISO date to jump to (Day Picker), or null for today. */
  focusDate: string | null;
}) {
  const [mode, setMode] = React.useState<"dayGridMonth" | "timeGridWeek">("dayGridMonth");
  const [selected, setSelected] = React.useState<string | null>(null);
  const calendarRef = React.useRef<{ getApi(): { gotoDate(date: string): void } } | null>(null);

  React.useEffect(() => {
    if (focusDate) calendarRef.current?.getApi().gotoDate(focusDate);
  }, [focusDate]);

  const events = React.useMemo(
    () =>
      rows.map((row, index) => ({
        id: `${row.starts_on}-${row.title}-${index}`,
        title: row.title,
        start: row.starts_on,
        // FullCalendar end is exclusive for all-day events.
        end: row.ends_on ? new Date(`${row.ends_on}T00:00:00Z`).getTime() + 86_400_000 : undefined,
        allDay: true,
        extendedProps: { type: row.date_type, details: row.details },
      })),
    [rows],
  );

  const selectedEvents = selected
    ? rows.filter((row) => row.starts_on <= selected && (row.ends_on ?? row.starts_on) >= selected)
    : [];

  return (
    <Card className="glass">
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold tracking-tight">Month &amp; week calendar</h2>
          <div className="flex gap-2">
            <Button
              type="button"
              size="compact"
              variant={mode === "dayGridMonth" ? "primary" : "secondary"}
              aria-pressed={mode === "dayGridMonth"}
              onClick={() => setMode("dayGridMonth")}
            >
              Month
            </Button>
            <Button
              type="button"
              size="compact"
              variant={mode === "timeGridWeek" ? "primary" : "secondary"}
              aria-pressed={mode === "timeGridWeek"}
              onClick={() => setMode("timeGridWeek")}
            >
              Week
            </Button>
          </div>
        </div>
        <div className="dayboard-fullcalendar min-w-0">
          <FullCalendar
            ref={calendarRef as never}
            plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
            initialView={mode}
            key={mode}
            headerToolbar={{ left: "prev,next today", center: "title", right: "" }}
            events={events}
            height="auto"
            firstDay={1}
            dayMaxEvents={3}
            dateClick={(info: { dateStr: string }) => setSelected(info.dateStr.slice(0, 10))}
            eventClick={(info: { event: { startStr: string } }) =>
              setSelected(info.event.startStr.slice(0, 10))
            }
          />
        </div>
        {selected ? (
          <div aria-live="polite" className="grid gap-1">
            <strong className="font-extrabold">{selected}</strong>
            {selectedEvents.length ? (
              selectedEvents.map((event) => (
                <span key={`${event.title}-${event.starts_on}`} className="font-medium text-cobalt-muted">
                  {event.title} · {DATE_TYPE_LABELS[event.date_type] ?? DATE_TYPE_LABELS.other}
                  {event.details ? ` · ${event.details}` : ""}
                </span>
              ))
            ) : (
              <span className="font-medium text-cobalt-muted">Nothing on this day.</span>
            )}
          </div>
        ) : (
          <p className="text-sm font-medium text-cobalt-muted">Tap a day to see what is on.</p>
        )}
      </CardContent>
    </Card>
  );
}
