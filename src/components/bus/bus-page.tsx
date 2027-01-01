"use client";

import { ArrowRight, ChevronDown, Pin } from "lucide-react";
import { useEffect, useState } from "react";
import { AlertsPanel } from "@/components/dates/alerts-panel";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
// Bus timings (legacy bus-timings.html + bus-runtime.js +
// service-tables.js): next departures first (both directions,
// Raja Park / Ajmeri Gate only), leave-by with walk buffer, share
// next buses, then the full timetable grouped by route in legacy
// source order with a weekend divider — no search, no inner scroll,
// every departure rendered.
import { ROUTES } from "@/lib/config/routes";
import {
  buildBusShareText,
  busDaysLabel,
  CAMPUS_STOP,
  CITY_STOPS_LABEL,
  CITY_STOPS_SENTENCE,
  formatBusTime,
  formatDuration,
  groupRoutes,
  istDateLabel,
  isWeekendEntry,
  leaveBy,
  type NextBus,
  nextBuses,
  RPCS,
  readWalkBuffer,
  recordShare,
  STORAGE_KEYS,
  useBusLeaveByEnabled,
  useBusSchedule,
  useBusShareEnabled,
  useIstNow,
  useShareFeedback,
  WALK_BUFFER_OPTIONS,
} from "@/lib/data";
import {
  BUS_PIN_KEY,
  BUS_REPORT_KINDS,
  BUS_REPORTS_KEY,
  type BusReportKind,
  busIcs,
  makeBusReport,
  type PinnedRoute,
  parsePinnedRoute,
  todayTimeline,
} from "@/lib/data/bus";
import { todayInIndia } from "@/lib/data/date-format";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

function NextBusCard({ title, next }: { title: string; next: NextBus | undefined }) {
  return (
    <Card className="glass" aria-live="polite">
      <CardContent className="flex flex-col gap-1 px-[var(--space-card-inset)] py-5 max700:px-[var(--space-3xl)] max700:py-4">
        <p className="mb-2 text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label-lg)] text-cobalt-muted uppercase">
          {title}
        </p>
        {next ? (
          <>
            <h2
              suppressHydrationWarning
              className="mb-1.5 text-[length:var(--type-next-bus)] leading-[var(--leading-tight)] font-extrabold tracking-[length:var(--tracking-tight)]"
            >
              {next.waitMinutes < 1
                ? "Next bus is departing now"
                : `Next bus ${formatDuration(next.waitMinutes)}`}
            </h2>
            <p suppressHydrationWarning className="text-[length:var(--type-small)] text-cobalt-muted">
              {next.from} → {next.to} · departs at {formatBusTime(next.time)}
              {next.dayOffset === 1 ? " tomorrow" : next.dayOffset > 1 ? ` in ${next.dayOffset} days` : ""}
            </p>
          </>
        ) : (
          <>
            <h2 className="mb-1.5 text-[length:var(--type-next-bus)] leading-[var(--leading-tight)] font-extrabold tracking-[length:var(--tracking-tight)]">
              No upcoming bus found
            </h2>
            <p className="text-[length:var(--type-small)] text-cobalt-muted">
              No departure is scheduled for this direction.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function BusPage() {
  const ist = useIstNow();
  const bus = useBusSchedule();
  const shareEnabled = useBusShareEnabled();
  const leaveByEnabled = useBusLeaveByEnabled();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [buffer, setBuffer] = useState<number>(() => (typeof window === "undefined" ? 10 : readWalkBuffer()));
  const [pin, setPin] = useState<PinnedRoute | null>(null);
  const [reportNote, setReportNote] = useState("");
  const [reportKind, setReportKind] = useState<BusReportKind>("late");
  const [reportState, setReportState] = useState("");
  useEffect(() => {
    try {
      setPin(parsePinnedRoute(JSON.parse(localStorage.getItem(BUS_PIN_KEY) || "null")));
    } catch {}
  }, []);

  const share = useShareFeedback({
    button: "Share next buses",
    shared: "Shared ✓",
    copied: "Buses copied ✓",
    failed: "Could not share",
  });

  const schedule = bus.data;

  if (!schedule) {
    return (
      <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
        <header>
          <h1 className="text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
            Bus timetable
          </h1>
        </header>
        <Card className="glass">
          <CardContent className="">
            <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
              {bus.isPending ? "Loading departures..." : "Timetable unavailable right now."}
            </p>
            <StateLine
              text={refreshStateText(false, bus.isError)}
              onRetry={bus.isError ? () => void bus.refetch() : undefined}
            />
          </CardContent>
        </Card>
      </section>
    );
  }

  const [nextFromCampus] = nextBuses(schedule, ist, 1, "fromCampus");
  const [nextToCampus] = nextBuses(schedule, ist, 1, "toCampus");
  const leave = nextFromCampus ? leaveBy(nextFromCampus, buffer) : null;

  function togglePin(route: PinnedRoute) {
    const next = pin && pin.from === route.from && pin.to === route.to ? null : route;
    setPin(next);
    try {
      if (next) localStorage.setItem(BUS_PIN_KEY, JSON.stringify(next));
      else localStorage.removeItem(BUS_PIN_KEY);
    } catch {}
  }
  function downloadIcs() {
    if (!nextFromCampus) return;
    const blob = new Blob([busIcs(nextFromCampus, todayInIndia())], { type: "text/calendar" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "next-bus.ics";
    a.click();
    URL.revokeObjectURL(url);
  }
  async function submitReport() {
    if (!nextFromCampus) return;
    const report = makeBusReport(reportKind, nextFromCampus, reportNote);
    try {
      const saved = JSON.parse(localStorage.getItem(BUS_REPORTS_KEY) || "[]") as unknown[];
      localStorage.setItem(BUS_REPORTS_KEY, JSON.stringify([...saved, report]));
    } catch {}
    try {
      const supabase = await getSupabaseBrowserClient();
      const { data } = await supabase.auth.getUser();
      if (!data.user) throw new Error("signed out");
      const { error } = await supabase.from("bus_reports").insert({
        user_id: data.user.id,
        kind: report.kind,
        from_stop: report.from,
        to_stop: report.to,
        departure_time: report.time,
        note: report.note,
      });
      if (error) throw error;
      setReportState("Report sent. Thank you.");
    } catch {
      setReportState("Report saved on this device; sending is not available yet.");
    }
    setReportNote("");
  }
  function pickBuffer(minutes: number) {
    setBuffer(minutes);
    try {
      localStorage.setItem(STORAGE_KEYS.busWalkBuffer, String(minutes));
    } catch {
      // Best-effort.
    }
  }

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <h1 className="text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
          Bus timetable
        </h1>
        {/* Bus data is the one place the campus name belongs. */}
        <p className="mt-2 text-[length:var(--type-small)] text-cobalt-muted">
          Routes between {CAMPUS_STOP}, {CITY_STOPS_SENTENCE}.
        </p>
        <StateLine
          text={bus.isError ? "Showing the last saved timetable; live updates could not be loaded." : null}
          onRetry={bus.isError ? () => void bus.refetch() : undefined}
        />
      </header>

      <section
        aria-label="Next buses"
        className="grid w-full grid-cols-1 gap-[var(--card-gap)] min701:grid-cols-2"
      >
        <NextBusCard title={`${CAMPUS_STOP} → ${CITY_STOPS_LABEL}`} next={nextFromCampus} />
        <NextBusCard title={`${CITY_STOPS_LABEL} → ${CAMPUS_STOP}`} next={nextToCampus} />
      </section>

      {leave && leaveByEnabled.data !== false ? (
        <Card className="glass" aria-label="Leave by">
          <CardContent className="flex flex-col gap-[var(--space-sm)]">
            <p className="text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label-lg)] text-cobalt-muted uppercase">
              Walk buffer
            </p>
            <h2
              suppressHydrationWarning
              className="mb-1.5 text-[length:var(--type-next-bus)] leading-[var(--leading-tight)] font-extrabold tracking-[length:var(--tracking-tight)]"
            >
              {leave.title}
            </h2>
            <p suppressHydrationWarning className="text-[length:var(--type-small)] text-cobalt-muted">
              {leave.detail}
            </p>
            <fieldset className="mt-1 flex flex-wrap gap-2">
              <legend className="sr-only">Walk buffer</legend>
              {WALK_BUFFER_OPTIONS.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  variant="secondary"
                  className={cn(
                    "min-h-[var(--control-height)] px-[var(--button-pad-x-sm)] py-[var(--button-pad-y)] text-[length:var(--type-small)] font-bold text-cobalt-text",
                    minutes === buffer && "pill-active",
                  )}
                  aria-pressed={minutes === buffer}
                  onClick={() => pickBuffer(minutes)}
                >
                  {minutes} min
                </Button>
              ))}
            </fieldset>
          </CardContent>
        </Card>
      ) : null}

      {shareEnabled.data !== false ? (
        <div className="flex justify-center">
          <button
            type="button"
            className="inline-flex min-h-[var(--control-height)] cursor-pointer items-center border-0 bg-transparent px-0 py-[var(--space-sm)] share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
            onClick={() =>
              void share.share(
                "Next buses",
                buildBusShareText(schedule, ist, istDateLabel(ist), `${window.location.origin}${ROUTES.bus}`),
                () => recordShare(RPCS.recordBusShare),
              )
            }
          >
            {share.label}
          </button>
        </div>
      ) : null}

      {pin ? (
        <Card className="glass" aria-label="Pinned route today">
          <CardContent className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-extrabold tracking-tight">
                Pinned · {pin.from} → {pin.to}
              </h2>
              <Button
                type="button"
                variant="secondary"
                className="min-h-[var(--control-height)] px-[var(--button-pad-x)]"
                onClick={() => togglePin(pin)}
              >
                Unpin
              </Button>
            </div>
            {todayTimeline(schedule, ist, pin).length ? (
              <ol className="grid gap-1">
                {todayTimeline(schedule, ist, pin).map((entry) => (
                  <li
                    key={entry.time}
                    className={cn(
                      "flex items-baseline justify-between gap-3 rounded-[var(--radius-inner)] px-3 py-2",
                      entry.state === "past" && "opacity-45",
                      entry.state === "next" && "border border-cobalt-cta/60 font-extrabold",
                    )}
                  >
                    <span className="tabular-nums">{formatBusTime(entry.time)}</span>
                    <span className="text-[length:var(--type-small)] text-cobalt-muted">
                      {entry.state === "past"
                        ? "Departed"
                        : entry.state === "next"
                          ? `Next · ${formatDuration(entry.waitMinutes)}`
                          : formatDuration(entry.waitMinutes)}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[length:var(--type-small)] text-cobalt-muted">
                No departures on this route today.
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <p className="text-center text-[length:var(--type-small)] text-cobalt-muted">
          Pin a route in the full schedule to see its day timeline here.
        </p>
      )}

      {nextFromCampus ? (
        <Card className="glass" aria-label="Calendar and report">
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-[var(--control-height)] flex-1 px-[var(--button-pad-x)]"
                onClick={downloadIcs}
              >
                Add next bus to calendar (.ics)
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-[length:var(--type-small)] font-bold">
                Report
                <select
                  aria-label="Report type"
                  value={reportKind}
                  onChange={(e) => setReportKind(e.target.value as BusReportKind)}
                  className="min-h-[var(--control-height)] rounded-[var(--radius-inner)] border border-border bg-transparent px-2"
                >
                  {BUS_REPORT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k.replace("-", " ")}
                    </option>
                  ))}
                </select>
              </label>
              <input
                aria-label="Report note"
                value={reportNote}
                onChange={(e) => setReportNote(e.target.value)}
                placeholder="Optional note"
                maxLength={280}
                className="min-h-[var(--control-height)] min-w-40 flex-1 rounded-[var(--radius-inner)] border border-border bg-transparent px-3"
              />
              <Button
                type="button"
                className="min-h-[var(--control-height)] px-[var(--button-pad-x)]"
                onClick={() => void submitReport()}
              >
                Send report
              </Button>
            </div>
            {reportState ? (
              <p aria-live="polite" className="text-[length:var(--type-small)] text-cobalt-muted">
                {reportState}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <AlertsPanel kind="bus" />

      <div className="flex justify-center">
        <Button
          type="button"
          className="menu-toggle max700:justify-between"
          aria-expanded={scheduleOpen}
          aria-controls="fullBusSchedule"
          onClick={() => setScheduleOpen((open) => !open)}
        >
          {scheduleOpen ? "Hide full bus schedule" : "See full bus schedule"}
          <ChevronDown
            aria-hidden
            className={cn("transition-transform duration-[var(--motion-fast)]", scheduleOpen && "rotate-180")}
          />
        </Button>
      </div>

      {scheduleOpen ? (
        <section
          id="fullBusSchedule"
          aria-label="Full bus schedule"
          className="grid grid-cols-1 gap-[var(--space-3xl)] min701:grid-cols-2"
        >
          {groupRoutes(schedule).map((group) => {
            const firstWeekend = group.entries.findIndex(isWeekendEntry);
            return (
              <Card key={`${group.from}::${group.to}`} className="glass overflow-hidden">
                <h2 className="flex items-center gap-[var(--space-lg)] bg-[var(--glass-fill)] px-[var(--corner-clearance)] py-[var(--space-lg)] text-[length:var(--type-body)] font-extrabold tracking-[length:var(--tracking-tight)]">
                  {group.from}
                  <ArrowRight className="size-4 shrink-0" aria-hidden />
                  {group.to}
                  <button
                    type="button"
                    className="ml-auto grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-cobalt-muted outline-none hover:bg-cobalt-inner-hover focus-visible:outline-2 focus-visible:outline-cobalt-cta"
                    aria-pressed={pin?.from === group.from && pin?.to === group.to}
                    aria-label={`${pin?.from === group.from && pin?.to === group.to ? "Unpin" : "Pin"} route ${group.from} to ${group.to}`}
                    onClick={() => togglePin({ from: group.from, to: group.to })}
                  >
                    <Pin
                      aria-hidden
                      className={cn(
                        "size-5",
                        pin?.from === group.from && pin?.to === group.to && "fill-cobalt-cta text-cobalt-cta",
                      )}
                    />
                  </button>
                </h2>
                <ul className="divide-y divide-border">
                  {group.entries.map((entry, index) => (
                    <li
                      key={`${entry.days.join(",")}-${entry.time}-${group.entries.slice(0, index).filter((e) => e.time === entry.time && e.days.join(",") === entry.days.join(",")).length}`}
                      aria-label={`${busDaysLabel(entry.days)} - ${formatBusTime(entry.time)}`}
                      className={cn(
                        "flex items-baseline justify-between gap-3 px-5 py-3",
                        index === firstWeekend &&
                          "border-t-[length:var(--dimension-dot)] border-t-cobalt-text",
                      )}
                    >
                      <span className="min-w-0 text-[length:var(--type-meta)] leading-[var(--leading-relaxed-sm)] font-semibold text-cobalt-muted">
                        {busDaysLabel(entry.days)} -
                      </span>
                      <strong className="text-[length:var(--type-body-sm)] leading-none font-bold whitespace-nowrap max700:text-[length:var(--type-small)] tabular-nums">
                        {formatBusTime(entry.time)}
                      </strong>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </section>
      ) : null}
    </section>
  );
}
