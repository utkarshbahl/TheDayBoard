"use client";

// Bus timings (legacy bus-timings.html + bus-runtime.js +
// service-tables.js): next departures first (both directions),
// leave-by with walk buffer, share next buses, then the full
// timetable grouped by route with search/filter. The departure list
// is virtualized (@tanstack/react-virtual) so a long Admin-edited
// schedule stays smooth; every departure is reachable by scrolling
// or filtering — nothing is capped.
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowRight, ChevronDown, Search, Share2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  type BusEntry,
  buildBusShareText,
  busDaysLabel,
  CAMPUS_STOP,
  formatBusTime,
  formatDuration,
  formatTime12,
  groupRoutes,
  istDateLabel,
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
import { cn } from "@/lib/utils";

function NextBusCard({ title, next }: { title: string; next: NextBus | undefined }) {
  return (
    <Card className="glass" aria-live="polite">
      <CardContent className="flex flex-col gap-1 p-5">
        <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">{title}</p>
        {next ? (
          <>
            <h2 suppressHydrationWarning className="text-2xl font-extrabold tracking-tight">
              {next.waitMinutes < 1
                ? "Next bus is departing now"
                : `Next bus ${formatDuration(next.waitMinutes)}`}
            </h2>
            <p suppressHydrationWarning className="text-sm font-semibold text-cobalt-muted">
              {next.from} → {next.to} · departs at {formatBusTime(next.time)}
              {next.dayOffset === 1 ? " tomorrow" : next.dayOffset > 1 ? ` in ${next.dayOffset} days` : ""}
            </p>
            {next.waitMinutes <= 10 ? (
              <Badge variant="alert" className="mt-2 self-start">
                Leaving soon
              </Badge>
            ) : null}
          </>
        ) : (
          <>
            <h2 className="text-2xl font-extrabold tracking-tight">No upcoming bus found</h2>
            <p className="text-sm font-semibold text-cobalt-muted">
              No departure is scheduled for this direction.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

type Row = { type: "header"; from: string; to: string } | { type: "entry"; entry: BusEntry };

export function BusPage() {
  const ist = useIstNow();
  const bus = useBusSchedule();
  const shareEnabled = useBusShareEnabled();
  const leaveByEnabled = useBusLeaveByEnabled();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [buffer, setBuffer] = useState<number>(() => (typeof window === "undefined" ? 10 : readWalkBuffer()));
  const scrollRef = useRef<HTMLDivElement>(null);

  const share = useShareFeedback({
    button: "Share next buses",
    shared: "Shared ✓",
    copied: "Buses copied ✓",
    failed: "Could not share",
  });

  const schedule = bus.data;
  const rows = useMemo<Row[]>(() => {
    if (!schedule) return [];
    const needle = query.trim().toLowerCase();
    const out: Row[] = [];
    for (const group of groupRoutes(schedule)) {
      const entries = group.entries.filter(
        (entry) =>
          !needle ||
          `${entry.from} ${entry.to} ${formatBusTime(entry.time)} ${busDaysLabel(entry.days)}`
            .toLowerCase()
            .includes(needle),
      );
      if (!entries.length) continue;
      out.push({ type: "header", from: group.from, to: group.to });
      for (const entry of entries) out.push({ type: "entry", entry });
    }
    return out;
  }, [schedule, query]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.type === "header" ? 52 : 44),
    overscan: 8,
  });

  if (!schedule) {
    return (
      <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
        <header>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Bus timetable</h1>
        </header>
        <Card className="glass">
          <CardContent className="p-6">
            <p className="text-[15px] font-medium text-cobalt-muted">Timetable unavailable right now.</p>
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

  function pickBuffer(minutes: number) {
    setBuffer(minutes);
    try {
      localStorage.setItem(STORAGE_KEYS.busWalkBuffer, String(minutes));
    } catch {
      // Best-effort.
    }
  }

  return (
    <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Bus timetable</h1>
        {/* Bus data is the one place the campus name belongs. */}
        <p className="mt-1 text-[15px] font-medium text-cobalt-muted">
          Routes between {CAMPUS_STOP}, Raja Park and Ajmeri Gate.
        </p>
        <StateLine
          text={bus.isError ? "Showing the last saved timetable; live updates could not be loaded." : null}
          onRetry={bus.isError ? () => void bus.refetch() : undefined}
        />
      </header>

      <section aria-label="Next buses" className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
        <NextBusCard title={`${CAMPUS_STOP} → Raja Park / Ajmeri Gate`} next={nextFromCampus} />
        <NextBusCard title={`Raja Park / Ajmeri Gate → ${CAMPUS_STOP}`} next={nextToCampus} />
      </section>

      {leave && leaveByEnabled.data !== false ? (
        <Card className="glass" aria-label="Leave by">
          <CardContent className="flex flex-col gap-2 p-5">
            <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">Walk buffer</p>
            <h2 suppressHydrationWarning className="text-2xl font-extrabold tracking-tight">
              {leave.title}
            </h2>
            <p suppressHydrationWarning className="text-sm font-semibold text-cobalt-muted">
              {leave.detail}
            </p>
            <fieldset className="mt-1 flex flex-wrap gap-2" aria-label="Walk buffer">
              {WALK_BUFFER_OPTIONS.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  size="sm"
                  variant={minutes === buffer ? "primary" : "secondary"}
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
        <Button
          type="button"
          className="w-full sm:w-auto sm:self-start"
          onClick={() =>
            void share.share(
              "Next buses",
              buildBusShareText(schedule, ist, istDateLabel(ist), `${window.location.origin}/bus-timings`),
              () => recordShare(RPCS.recordBusShare),
            )
          }
        >
          <Share2 aria-hidden />
          {share.label}
        </Button>
      ) : null}

      <div>
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          aria-expanded={scheduleOpen}
          aria-controls="fullBusSchedule"
          onClick={() => setScheduleOpen((open) => !open)}
        >
          {scheduleOpen ? "Hide full bus schedule" : "See full bus schedule"}
          <ChevronDown
            aria-hidden
            className={cn("transition-transform duration-150", scheduleOpen && "rotate-180")}
          />
        </Button>
      </div>

      {scheduleOpen ? (
        <section id="fullBusSchedule" aria-label="Full bus schedule" className="flex flex-col gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-cobalt-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search route, place or time…"
              aria-label="Search bus schedule"
              className="pl-11"
            />
          </div>

          <Card className="glass overflow-hidden">
            {rows.length === 0 ? (
              <CardContent className="p-6">
                <p className="text-[15px] font-medium text-cobalt-muted">No departures match “{query}”.</p>
              </CardContent>
            ) : (
              <div ref={scrollRef} className="max-h-[70dvh] overflow-y-auto">
                <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
                  {virtualizer.getVirtualItems().map((item) => {
                    const row = rows[item.index];
                    return (
                      <div
                        key={item.key}
                        className="absolute top-0 left-0 w-full"
                        style={{
                          height: `${item.size}px`,
                          transform: `translateY(${item.start}px)`,
                        }}
                      >
                        {row.type === "header" ? (
                          <h2 className="flex h-full items-center gap-2 px-5 pt-3 text-base font-extrabold tracking-tight">
                            {row.from}
                            <ArrowRight className="size-4 text-cobalt-cta" aria-hidden />
                            {row.to}
                          </h2>
                        ) : (
                          <div className="flex h-full items-center justify-between gap-3 border-t border-border/60 px-5">
                            <span className="min-w-0 truncate text-sm font-medium text-cobalt-muted">
                              {busDaysLabel(row.entry.days)}
                            </span>
                            <strong className="text-[15px] font-extrabold tabular-nums">
                              {formatBusTime(row.entry.time)}
                            </strong>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>
          <p className="text-xs font-semibold text-cobalt-muted">
            Times in IST. Next departure from campus:{" "}
            {nextFromCampus
              ? `${formatTime12(nextFromCampus.time)} to ${nextFromCampus.to}`
              : "none scheduled"}
            .
          </p>
        </section>
      ) : null}
    </section>
  );
}
