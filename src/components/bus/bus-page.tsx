"use client";

// Bus timings (legacy bus-timings.html + bus-runtime.js +
// service-tables.js): next departures first (both directions,
// Raja Park / Ajmeri Gate only), leave-by with walk buffer, share
// next buses, then the full timetable grouped by route in legacy
// source order with a weekend divider — no search, no inner scroll,
// every departure rendered.
import { ArrowRight, ChevronDown } from "lucide-react";
import { useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  buildBusShareText,
  busDaysLabel,
  CAMPUS_STOP,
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
import { cn } from "@/lib/utils";

function NextBusCard({ title, next }: { title: string; next: NextBus | undefined }) {
  return (
    <Card className="glass" aria-live="polite">
      <CardContent className="flex flex-col gap-1 px-[calc(22px*var(--spacing-scale,1))] py-5 max-[700px]:px-[calc(17px*var(--spacing-scale,1))] max-[700px]:py-4">
        <p className="mb-2 text-[0.5875rem] font-extrabold tracking-[1.4px] text-cobalt-muted uppercase">{title}</p>
        {next ? (
          <>
            <h2 suppressHydrationWarning className="mb-1.5 text-[clamp(18.2px,2.97vw,26.4px)] leading-[1.1] font-extrabold tracking-[-1.1px]">
              {next.waitMinutes < 1
                ? "Next bus is departing now"
                : `Next bus ${formatDuration(next.waitMinutes)}`}
            </h2>
            <p suppressHydrationWarning className="text-[0.76375rem] text-cobalt-muted">
              {next.from} → {next.to} · departs at {formatBusTime(next.time)}
              {next.dayOffset === 1 ? " tomorrow" : next.dayOffset > 1 ? ` in ${next.dayOffset} days` : ""}
            </p>
          </>
        ) : (
          <>
            <h2 className="mb-1.5 text-[clamp(18.2px,2.97vw,26.4px)] leading-[1.1] font-extrabold tracking-[-1.1px]">No upcoming bus found</h2>
            <p className="text-[0.76375rem] text-cobalt-muted">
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

  const share = useShareFeedback({
    button: "Share next buses",
    shared: "Shared ✓",
    copied: "Buses copied ✓",
    failed: "Could not share",
  });

  const schedule = bus.data;

  if (!schedule) {
    return (
      <section className="wrap flex flex-col gap-5 page-shell">
        <header>
          <h1 className="text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">Bus timetable</h1>
        </header>
        <Card className="glass">
          <CardContent className="p-6">
            <p className="text-[0.9375rem] font-medium text-cobalt-muted">Timetable unavailable right now.</p>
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
    <section className="wrap flex flex-col gap-5 page-shell">
      <header>
        <h1 className="text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">Bus timetable</h1>
        {/* Bus data is the one place the campus name belongs. */}
        <p className="mt-2 text-[0.8225rem] text-cobalt-muted">
          Routes between {CAMPUS_STOP}, Raja Park and Ajmeri Gate.
        </p>
        <StateLine
          text={bus.isError ? "Showing the last saved timetable; live updates could not be loaded." : null}
          onRetry={bus.isError ? () => void bus.refetch() : undefined}
        />
      </header>

      <section aria-label="Next buses" className="grid w-full grid-cols-1 gap-4 min-[701px]:grid-cols-2 max-[700px]:gap-3">
        <NextBusCard title={`${CAMPUS_STOP} → Raja Park / Ajmeri Gate`} next={nextFromCampus} />
        <NextBusCard title={`Raja Park / Ajmeri Gate → ${CAMPUS_STOP}`} next={nextToCampus} />
      </section>

      {leave && leaveByEnabled.data !== false ? (
        <Card className="glass" aria-label="Leave by">
          <CardContent className="flex flex-col gap-2 p-5">
            <p className="text-[0.5875rem] font-extrabold tracking-[1.4px] text-cobalt-muted uppercase">Walk buffer</p>
            <h2 suppressHydrationWarning className="mb-1.5 text-[clamp(18.2px,2.97vw,26.4px)] leading-[1.1] font-extrabold tracking-[-1.1px]">
              {leave.title}
            </h2>
            <p suppressHydrationWarning className="text-[0.76375rem] text-cobalt-muted">
              {leave.detail}
            </p>
            <fieldset className="mt-1 flex flex-wrap gap-2" aria-label="Walk buffer">
              {WALK_BUFFER_OPTIONS.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  variant="secondary"
                  className={cn("min-h-11 px-4 py-2 text-[0.705rem] font-bold text-cobalt-muted", minutes === buffer && "border-cobalt-cta text-cobalt-text")}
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
            className="inline-flex min-h-11 cursor-pointer items-center border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
            onClick={() =>
              void share.share(
                "Next buses",
                buildBusShareText(schedule, ist, istDateLabel(ist), `${window.location.origin}/bus-timings`),
                () => recordShare(RPCS.recordBusShare),
              )
            }
          >
            {share.label}
          </button>
        </div>
      ) : null}

      <div>
        <Button
          type="button"
          variant="secondary"
          className="menu-toggle"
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
        <section
          id="fullBusSchedule"
          aria-label="Full bus schedule"
          className="grid grid-cols-1 gap-[calc(18px*var(--spacing-scale,1))] min-[701px]:grid-cols-2"
        >
          {groupRoutes(schedule).map((group) => {
            const firstWeekend = group.entries.findIndex(isWeekendEntry);
            return (
              <Card key={`${group.from}::${group.to}`} className="glass overflow-hidden">
                <h2 className="flex items-center gap-[11px] bg-[var(--glass-fill)] glass-blur px-[var(--corner-clearance)] py-2 text-[0.94rem] font-extrabold tracking-[-0.35px]">
                  {group.from}
                  <ArrowRight className="size-4 shrink-0" aria-hidden />
                  {group.to}
                </h2>
                <ul className="divide-y divide-border">
                  {group.entries.map((entry, index) => (
                    <li
                      key={`${entry.days.join(",")}-${entry.time}-${group.entries.slice(0, index).filter((e) => e.time === entry.time && e.days.join(",") === entry.days.join(",")).length}`}
                      aria-label={`${busDaysLabel(entry.days)} - ${formatBusTime(entry.time)}`}
                      className={cn(
                        "flex items-baseline justify-between gap-3 px-5 py-3",
                        index === firstWeekend && "border-t-[3px] border-t-cobalt-text",
                      )}
                    >
                      <span className="min-w-0 text-[0.64625rem] leading-[1.35] text-cobalt-muted">
                        {busDaysLabel(entry.days)} -
                      </span>
                      <strong className="text-[0.88125rem] leading-none font-bold whitespace-nowrap max-[700px]:text-[0.8225rem] tabular-nums">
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
