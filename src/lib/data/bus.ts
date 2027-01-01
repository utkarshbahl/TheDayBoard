// Bus timetable: pure next-departure / leave-by / share logic (ported
// from legacy scripts/home-time.js, scripts/bus-runtime.js,
// scripts/bus-data.js, config BUS_SHARE / BUS_LEAVE_BY) and the live
// fetch (Supabase site_settings bus_schedule_data, built-in default
// until it loads).
import { BUS_DAY_NAMES, DEFAULT_BUS_SCHEDULE } from "./defaults";
import { parseStoredJson } from "./json";
import { type BusEntry, type BusSchedule, busScheduleSchema } from "./schemas";
import { fetchSiteSetting, SITE_SETTING_KEYS, STORAGE_KEYS } from "./settings";
import { formatBusTime, formatMinuteOfDay, formatTime12, type IstParts, toMinutes } from "./time";

// Campus stop as named in the schedule data (legacy BUS_SHARE.campusStop).
// This is bus data, the one place the campus name belongs in copy.
export const CAMPUS_STOP = "LNMIIT";

export interface NextBus extends BusEntry {
  dayOffset: number;
  /** Minutes until departure. 0 = departing now (legacy), never past. */
  waitMinutes: number;
}

export type BusDirection = "fromCampus" | "toCampus" | "any";

export const CITY_STOPS = ["Raja Park", "Ajmeri Gate"] as const;
export const CITY_STOPS_LABEL = CITY_STOPS.join(" / ");
export const CITY_STOPS_SENTENCE = CITY_STOPS.join(" and ");

function matchesDirection(entry: BusEntry, direction: BusDirection): boolean {
  // Legacy next-bus cards only ever consider Raja Park / Ajmeri Gate.
  if (direction === "fromCampus")
    return entry.from === CAMPUS_STOP && (CITY_STOPS as readonly string[]).includes(entry.to);
  if (direction === "toCampus")
    return entry.to === CAMPUS_STOP && (CITY_STOPS as readonly string[]).includes(entry.from);
  return true;
}

/**
 * Next departures in IST, soonest first, duplicates in the schedule
 * data collapsed (legacy share builder deduped; the timetable itself
 * contains duplicate Monday entries). Looks ahead a full week so an
 * answer always exists for a valid schedule. Holidays run the
 * weekend pattern today (legacy home-time rule).
 */
export function nextBuses(
  schedule: BusSchedule,
  ist: IstParts,
  count = 3,
  direction: BusDirection = "fromCampus",
  isHoliday = false,
): NextBus[] {
  const entries = [...schedule.weekday, ...schedule.weekend].filter((entry) =>
    matchesDirection(entry, direction),
  );
  const seen = new Set<string>();
  const out: NextBus[] = [];
  for (let offset = 0; offset <= 7 && out.length < count; offset += 1) {
    const day = (ist.day + offset) % 7;
    const dayEntries = entries
      .filter((entry) =>
        offset === 0 && isHoliday
          ? entry.days.includes(0) || entry.days.includes(6)
          : entry.days.includes(day),
      )
      .map((entry) => ({
        ...entry,
        dayOffset: offset,
        waitMinutes: offset * 1440 + toMinutes(entry.time) - ist.minuteOfDay,
      }))
      .filter((entry) => entry.waitMinutes >= 0)
      .sort((a, b) => a.waitMinutes - b.waitMinutes);
    for (const entry of dayEntries) {
      const key = `${entry.dayOffset}|${entry.time}|${entry.from}|${entry.to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (out.length < count) out.push(entry);
    }
  }
  return out;
}

export interface RouteGroup {
  from: string;
  to: string;
  entries: BusEntry[];
}

/**
 * Full timetable grouped by route in legacy source order: weekday
 * table first, weekend table appended, groups and entries in the
 * order they first appear (service-tables.js) — never re-sorted, so
 * the first weekend entry in a group is its weekend divider.
 */
export function groupRoutes(schedule: BusSchedule): RouteGroup[] {
  const groups = new Map<string, RouteGroup>();
  for (const entry of [...schedule.weekday, ...schedule.weekend]) {
    const key = `${entry.from}::${entry.to}`;
    const group = groups.get(key) ?? { from: entry.from, to: entry.to, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Weekend-pattern entry (Saturday, Sunday & holidays). */
export function isWeekendEntry(entry: BusEntry): boolean {
  return entry.days.includes(0) && entry.days.includes(6);
}

/** Legacy busDaysLabel. */
export function busDaysLabel(days: number[]): string {
  const key = [...days].sort((a, b) => a - b).join(",");
  if (key === "1,2,3,4,5") return "Monday to Friday";
  if (key === "0,6") return "Saturday, Sunday & holidays";
  if (days.length === 1) return days[0] === 5 ? "Fridays" : BUS_DAY_NAMES[days[0]];
  return days.map((day) => BUS_DAY_NAMES[day]).join(", ");
}

export const WALK_BUFFER_OPTIONS = [5, 10, 15, 20] as const;
export const DEFAULT_WALK_BUFFER = 10;

export function readWalkBuffer(): number {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEYS.busWalkBuffer));
    return (WALK_BUFFER_OPTIONS as readonly number[]).includes(saved) ? saved : DEFAULT_WALK_BUFFER;
  } catch {
    return DEFAULT_WALK_BUFFER;
  }
}

export interface LeaveBy {
  /** "Leave by 9:50 AM" or "Leave now". */
  title: string;
  detail: string;
  leaveInMinutes: number;
}

/** Next campus bus minus the walk buffer (legacy renderLeaveBy). */
export function leaveBy(next: NextBus, buffer: number): LeaveBy {
  const leaveInMinutes = next.waitMinutes - buffer;
  const leaveMinute = next.dayOffset * 1440 + toMinutes(next.time) - buffer;
  const title =
    leaveInMinutes <= 0 && next.dayOffset === 0 ? "Leave now" : `Leave by ${formatMinuteOfDay(leaveMinute)}`;
  const detail = `${next.dayOffset ? "Tomorrow · for" : "For"} the ${formatTime12(next.time)} bus to ${next.to} · ${buffer} min walk buffer`;
  return { title, detail, leaveInMinutes };
}

/**
 * Share text (legacy buildBusShareText): next few departures each
 * direction, soonest first, then the full-timetable link.
 */
export function buildBusShareText(
  schedule: BusSchedule,
  ist: IstParts,
  dateLabel: string,
  url: string,
  perDirection = 3,
): string {
  const dayLabel = (bus: NextBus) =>
    bus.dayOffset === 0
      ? "Today"
      : bus.dayOffset === 1
        ? "Tomorrow"
        : BUS_DAY_NAMES[(ist.day + bus.dayOffset) % 7];
  const lines = [`Next buses — ${dateLabel}`, ""];
  const sections: Array<[string, BusDirection]> = [
    ["From campus:", "fromCampus"],
    ["To campus:", "toCampus"],
  ];
  for (const [heading, direction] of sections) {
    lines.push(heading);
    const buses = nextBuses(schedule, ist, perDirection, direction);
    if (!buses.length) lines.push("No upcoming bus found.");
    for (const bus of buses) {
      lines.push(`${dayLabel(bus)} ${formatTime12(bus.time)} · ${bus.from} → ${bus.to}`);
    }
    lines.push("");
  }
  lines.push(`Full timetable: ${url}`);
  return lines.join("\n");
}

export { formatBusTime };

export function parseBusSchedule(raw: unknown): BusSchedule | null {
  const parsed = busScheduleSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Live schedule from Admin settings; unset -> built-in default. */
export async function fetchBusSchedule(): Promise<BusSchedule> {
  const value = await fetchSiteSetting(SITE_SETTING_KEYS.busScheduleData);
  if (!value) return DEFAULT_BUS_SCHEDULE;
  const schedule = parseBusSchedule(parseStoredJson(value));
  if (!schedule) throw new Error("Saved bus schedule has an invalid format.");
  return schedule;
}

// --- Pin route, faded timeline, ICS export, delay report ---
export const BUS_PIN_KEY = "thedayboard-bus-pin-v1";
export const BUS_REPORTS_KEY = "thedayboard-bus-reports-v1";
export interface PinnedRoute {
  from: string;
  to: string;
}
export function parsePinnedRoute(raw: unknown): PinnedRoute | null {
  const r = raw as PinnedRoute | null;
  return r && typeof r.from === "string" && typeof r.to === "string" && r.from && r.to
    ? { from: r.from, to: r.to }
    : null;
}
export type TimelineState = "past" | "next" | "later";
export interface TimelineEntry extends BusEntry {
  state: TimelineState;
  waitMinutes: number;
}
/** Today's departures for a route, past ones faded by the UI. */
export function todayTimeline(
  schedule: BusSchedule,
  ist: IstParts,
  route: PinnedRoute,
  isHoliday = false,
): TimelineEntry[] {
  const entries = [...schedule.weekday, ...schedule.weekend]
    .filter((e) => e.from === route.from && e.to === route.to)
    .filter((e) => (isHoliday ? e.days.includes(0) || e.days.includes(6) : e.days.includes(ist.day)));
  const seen = new Set<string>();
  const unique: BusEntry[] = [];
  for (const e of entries) {
    const k = e.time;
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(e);
    }
  }
  const sorted = unique.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
  let nextMarked = false;
  return sorted.map((e) => {
    const waitMinutes = toMinutes(e.time) - ist.minuteOfDay;
    const state: TimelineState = waitMinutes < 0 ? "past" : nextMarked ? "later" : "next";
    if (state === "next") nextMarked = true;
    return { ...e, state, waitMinutes };
  });
}
const icsEscape = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
/** One departure as an .ics event (IST wall time, Asia/Kolkata TZID). */
export function busIcs(next: NextBus, dateIso: string, stamp = new Date()): string {
  const [h, m] = next.time.split(":").map(Number);
  const endTotal = h * 60 + m + 30;
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = dateIso.replace(/-/g, "");
  const dt = (total: number) => `${day}T${pad(Math.floor(total / 60) % 24)}${pad(total % 60)}00`;
  const stampStr = stamp
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TheDayBoard//Bus//EN",
    "BEGIN:VEVENT",
    `UID:bus-${day}-${next.time.replace(":", "")}-${icsEscape(next.from)}-${icsEscape(next.to)}@thedayboard`,
    `DTSTAMP:${stampStr}`,
    `DTSTART;TZID=Asia/Kolkata:${dt(h * 60 + m)}`,
    `DTEND;TZID=Asia/Kolkata:${dt(endTotal)}`,
    `SUMMARY:${icsEscape(`Bus ${next.from} → ${next.to}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
}
export const BUS_REPORT_KINDS = ["late", "missed", "crowded", "wrong-time"] as const;
export type BusReportKind = (typeof BUS_REPORT_KINDS)[number];
export interface BusReport {
  at: number;
  kind: BusReportKind;
  from: string;
  to: string;
  time: string;
  note: string;
}
export function makeBusReport(
  kind: BusReportKind,
  entry: { from: string; to: string; time: string },
  note = "",
  at = Date.now(),
): BusReport {
  return { at, kind, from: entry.from, to: entry.to, time: entry.time, note: note.trim().slice(0, 280) };
}
