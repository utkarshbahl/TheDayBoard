// Central date/time formatting: the single source for every
// Intl.DateTimeFormat / toLocale* date call site, so locale,
// timezone and shape never drift page to page. Each function
// preserves the exact legacy output of the call site it replaced.
import { format } from "date-fns";

export const IST_TIME_ZONE = "Asia/Kolkata";

const istDayMonth = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "numeric",
  month: "short",
});
const istTime12 = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const istDayMonthYear = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});
const istNumericDate = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: IST_TIME_ZONE,
});
const istMediumDateTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: IST_TIME_ZONE,
});
const istIsoDate = new Intl.DateTimeFormat("en-CA", { timeZone: IST_TIME_ZONE });
const utcMonthLong = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const utcDayMonthShort = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const utcWeekdayShort = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const enInDayMonthTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
const enInTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
const enInWeekdayNarrow = new Intl.DateTimeFormat("en-IN", { weekday: "narrow" });
const istPartsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST_TIME_ZONE,
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Raw IST calendar/clock parts (weekday short, y/m/d, h23 time). */
export function istDateTimeParts(date: Date): Record<string, string> {
  return Object.fromEntries(istPartsFormatter.formatToParts(date).map((p) => [p.type, p.value]));
}

/** "31 Dec · 11:59 pm IST" footer clock (legacy site-chrome). */
export function formatIstClock(now: Date = new Date()): string {
  return `${istDayMonth.format(now)} \u00b7 ${istTime12.format(now)} IST`;
}

/** "31 Dec 2026" in IST (holidays, Admin academic dates). */
export function formatIstDayMonthYear(date: Date): string {
  return istDayMonthYear.format(date);
}

/** Same, from an ISO calendar date pinned to IST noon. */
export function formatIstIsoDayMonthYear(iso: string): string {
  return istDayMonthYear.format(new Date(`${iso}T12:00:00+05:30`));
}

/** "31/12/2026" in IST (Lost & Found posted label). */
export function formatIstNumericDate(date: Date): string {
  return istNumericDate.format(date);
}

/** Medium date + short time in IST (Placements updated stamp). */
export function formatUpdatedIst(date: Date): string {
  return istMediumDateTime.format(date);
}

/** IST calendar date as ISO "2026-12-31". */
export function todayInIndia(now: Date = new Date()): string {
  return istIsoDate.format(now);
}

/** Calendar-grid labels, UTC-pinned so the grid never shifts. */
export function formatUtcMonthLong(date: Date): string {
  return utcMonthLong.format(date);
}
export function formatUtcDayMonthShort(date: Date): string {
  return utcDayMonthShort.format(date);
}
export function formatUtcWeekdayShort(date: Date): string {
  return utcWeekdayShort.format(date);
}

/** "31 Dec, 11:59 pm" en-IN, device timezone (Admin logs/rooms). */
export function formatEnInDayMonthTime(date: Date): string {
  return enInDayMonthTime.format(date);
}

/** "11:59 pm" en-IN, device timezone (Jam auto-close). */
export function formatEnInTime(date: Date): string {
  return enInTime.format(date);
}

/** Single-letter weekday, en-IN (Admin trend axis). */
export function formatEnInWeekdayNarrow(date: Date): string {
  return enInWeekdayNarrow.format(date);
}

/** Device locale/timezone defaults, exactly as legacy toLocale*. */
export function formatLocalDateTime(date: Date): string {
  return date.toLocaleString();
}
export function formatLocalDate(date: Date): string {
  return date.toLocaleDateString();
}
export function formatLocalTime(date: Date, withSeconds = false): string {
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" as const } : {}),
  });
}

/** "31 December 2026" for an IST calendar date (share headings). */
export function formatIstLongDate(
  parts: { year: number; month: number; date: number },
  dayOffset = 0,
): string {
  const base = new Date(Date.UTC(parts.year, parts.month - 1, parts.date + dayOffset));
  return format(base, "d MMMM yyyy");
}
