// Pure IST (Asia/Kolkata) time helpers, ported from legacy
// scripts/home-time.js + the formatters in home-dashboard.js /
// bus-data.js. All "next" logic works in IST minutes-of-day so the
// answer is identical whatever timezone the device or server is in.
import { format } from "date-fns";

export const IST_TIME_ZONE = "Asia/Kolkata";

export interface IstParts {
  /** 0 = Sunday .. 6 = Saturday, in IST. */
  day: number;
  /** Minutes since IST midnight. */
  minuteOfDay: number;
  /** IST calendar date parts, for labels. */
  year: number;
  month: number; // 1-12
  date: number; // 1-31
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function istParts(date: Date = new Date()): IstParts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: IST_TIME_ZONE,
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return {
    day: WEEKDAY_INDEX[parts.weekday] ?? 0,
    minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute),
    year: Number(parts.year),
    month: Number(parts.month),
    date: Number(parts.day),
  };
}

/** "07:30" -> 450. Assumes schema-validated HH:MM. */
export function toMinutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** 450 -> "7:30 AM" (legacy formatTime). */
export function formatTime12(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

/** Minutes-of-day -> "7:30 AM", wrapping past midnight. */
export function formatMinuteOfDay(minuteOfDay: number): string {
  const wrapped = ((minuteOfDay % 1440) + 1440) % 1440;
  const hour = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

/** Legacy bus format: noon is spelled out. */
export function formatBusTime(time: string): string {
  if (time === "12:00") return "12:00 noon";
  return formatTime12(time);
}

/** Legacy formatDuration: "now" / "in 25 min" / "in 1h 5m" / "in 2h". */
export function formatDuration(minutes: number): string {
  if (minutes < 1) return "now";
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  if (!hours) return `in ${remaining} min`;
  return remaining ? `in ${hours}h ${remaining}m` : `in ${hours}h`;
}

/** "31 December 2026" for an IST date (share headings, legacy en-GB). */
export function istDateLabel(parts: IstParts, dayOffset = 0): string {
  const base = new Date(Date.UTC(parts.year, parts.month - 1, parts.date + dayOffset));
  return format(base, "d MMMM yyyy");
}

/** Monday-first menu index (0 = Monday) for an IST weekday + offset. */
export function menuDayIndex(istDay: number, dayOffset = 0): number {
  return (((istDay + 6) % 7) + dayOffset) % 7;
}
