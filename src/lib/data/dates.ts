// Academic dates / year calendar, ported from legacy dates.html and
// scripts/{dates,upcoming-holidays}.js + config ACADEMIC_DATES.
// Source: Supabase academic_dates (all rows, paged).
import { differenceInCalendarDays } from "date-fns";

import { UI_CONSTANTS } from "@/lib/config/site";
import { IST_TIME_ZONE } from "./date-format";
import { supabaseClient } from "./settings";

export const DATES_TABLE = "academic_dates";
/** Official calendar documents + term ranges (single source; update yearly here). */
export const ACADEMIC_CALENDAR = {
  label: "Academic calendar 2026–27",
  calendarPdfUrl: "https://lnmiit.ac.in/uploaded_files/Academic-Calendar-2026-27.pdf",
  holidayPdfUrl: "https://lnmiit.ac.in/uploaded_files/List-of-Holiday-2026.pdf",
  terms: [
    ["Odd semester", "Aug 10–Dec 15, 2026", "Classes begin Aug 10 · end-term exams Dec 4–15"],
    ["Even semester", "Jan 4–May 19, 2027", "Classes begin Jan 4 · end-term exams May 6–19"],
    ["Summer term", "May 31–Jul 16, 2027", "Student vacation begins May 20"],
  ],
} as const;
export type DateType = "break" | "holiday" | "exam" | "registration" | "academic" | "other";

export interface AcademicDate {
  title: string;
  starts_on: string;
  ends_on: string | null;
  date_type: string;
  details: string | null;
}

// Legacy ACADEMIC_DATES: highest priority type colours the day and
// counts in the summary; lower ones still list in the tooltip.
export const DATE_TYPE_PRIORITY: Record<string, number> = {
  break: 0,
  holiday: 1,
  exam: 2,
  registration: 3,
  academic: 4,
  other: 5,
};
export const DATE_TYPE_LABELS: Record<string, string> = {
  break: "Vacation / break",
  holiday: "Holiday",
  exam: "Exam",
  registration: "Registration",
  academic: "Academic date",
  other: "Other",
};

const typePriority = (type: string) => DATE_TYPE_PRIORITY[type] ?? DATE_TYPE_PRIORITY.other;
export const sortByPriority = (events: AcademicDate[]): AcademicDate[] =>
  [...events].sort(
    (a, b) => typePriority(a.date_type) - typePriority(b.date_type) || a.title.localeCompare(b.title),
  );

export const dateByISO = (iso: string) => new Date(`${iso}T12:00:00Z`);
export const isoDate = (date: Date) =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
const plusDays = (date: Date, count: number) => {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + count);
  return next;
};

/** Displayed year: current calendar year (IST). */
export const displayedCalendarYear = (now = new Date()) =>
  Number(new Intl.DateTimeFormat("en-CA", { timeZone: IST_TIME_ZONE, year: "numeric" }).format(now));

export function rowsForYear(rows: AcademicDate[], year: number): AcademicDate[] {
  return rows.filter(
    (item) =>
      item.starts_on.slice(0, 4) === String(year) ||
      (item.ends_on !== null && item.ends_on.slice(0, 4) === String(year)),
  );
}

/** Day -> events (deduped per title+type), ranges expanded, year only. */
export function createDateMap(yearRows: AcademicDate[], year: number): Map<string, AcademicDate[]> {
  const map = new Map<string, AcademicDate[]>();
  for (const row of yearRows) {
    const yearStart = dateByISO(`${year}-01-01`);
    const yearEnd = dateByISO(`${year}-12-31`);
    const rawStart = dateByISO(row.starts_on);
    const rawEnd = row.ends_on ? dateByISO(row.ends_on) : rawStart;
    const start = rawStart < yearStart ? yearStart : rawStart;
    const end = rawEnd > yearEnd ? yearEnd : rawEnd;
    for (let day = new Date(start); day <= end; day = plusDays(day, 1)) {
      const key = isoDate(day);
      const dayEvents = map.get(key) ?? [];
      if (!dayEvents.some((event) => event.title === row.title && event.date_type === row.date_type)) {
        dayEvents.push(row);
      }
      map.set(key, dayEvents);
    }
  }
  return map;
}

/** Each day counted once, under its highest-priority type (legacy). */
export function summarizeYear(dateMap: Map<string, AcademicDate[]>) {
  const countDays = (types: string[]) =>
    [...dateMap.values()].filter((events) => {
      const primary = sortByPriority(events)[0];
      return primary !== undefined && types.includes(primary.date_type);
    }).length;
  return {
    breaks: countDays(["break"]),
    holidays: countDays(["holiday"]),
    academic: countDays(["exam", "registration", "academic"]),
  };
}

export interface UpcomingHoliday {
  date: string;
  name: string;
  note: string | null;
}

/** Legacy upcoming-holidays.js: holidays from today (IST) onward. */
export function upcomingHolidays(rows: AcademicDate[], todayIso: string): UpcomingHoliday[] {
  return rows
    .filter((row) => row.date_type === "holiday" && (row.ends_on ?? row.starts_on) >= todayIso)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
    .map((row) => ({ date: row.starts_on, name: row.title, note: row.details }));
}

export interface NextBreak {
  title: string;
  startsOn: string;
  endsOn: string;
  daysAway: number;
  type: string;
}

/** Next holiday/break from today (IST), for the countdown card. */
export function nextBreak(rows: AcademicDate[], todayIso: string): NextBreak | null {
  const upcoming = rows
    .filter(
      (row) =>
        (row.date_type === "holiday" || row.date_type === "break") &&
        (row.ends_on ?? row.starts_on) >= todayIso,
    )
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const next = upcoming[0];
  if (!next) return null;
  return {
    title: next.title,
    startsOn: next.starts_on,
    endsOn: next.ends_on ?? next.starts_on,
    daysAway: Math.max(0, differenceInCalendarDays(dateByISO(next.starts_on), dateByISO(todayIso))),
    type: next.date_type,
  };
}

export interface LongWeekend {
  title: string;
  startsOn: string;
  endsOn: string;
  days: number;
}

/**
 * Long-weekend planner: holiday/break ranges that join a weekend
 * into 3+ consecutive days off. Weekends extend the range on both
 * sides; overlapping results are merged by start date.
 */
export function upcomingLongWeekends(rows: AcademicDate[], todayIso: string): LongWeekend[] {
  const isWeekend = (date: Date) => date.getUTCDay() === 0 || date.getUTCDay() === 6;
  const results = new Map<string, LongWeekend>();
  for (const row of rows) {
    if (row.date_type !== "holiday" && row.date_type !== "break") continue;
    let start = dateByISO(row.starts_on);
    let end = dateByISO(row.ends_on ?? row.starts_on);
    if (isoDate(end) < todayIso) continue;
    while (isWeekend(plusDays(start, -1))) start = plusDays(start, -1);
    while (isWeekend(plusDays(end, 1))) end = plusDays(end, 1);
    const days = differenceInCalendarDays(end, start) + 1;
    if (days < 3) continue;
    const key = isoDate(start);
    const existing = results.get(key);
    if (!existing || days > existing.days) {
      results.set(key, { title: row.title, startsOn: key, endsOn: isoDate(end), days });
    }
  }
  return [...results.values()].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

export { todayInIndia } from "./date-format";

// --- Fetch (paged, legacy fetchAllRows + 8s timeout) ---
interface DatesQuery {
  select(columns: string): {
    order(column: string): {
      order(column: string): {
        range(
          from: number,
          to: number,
        ): Promise<{ data: AcademicDate[] | null; error: { message: string } | null }>;
      };
    };
  };
}

const PAGE_SIZE = 500; // legacy LIMITS.fetchPageSize; never a display cap

export async function fetchAcademicDates(): Promise<AcademicDate[]> {
  const supabase = await supabaseClient();
  if (!supabase) throw new Error("Academic dates are unavailable.");
  const table = supabase.from(DATES_TABLE) as unknown as DatesQuery;
  const load = async (): Promise<AcademicDate[]> => {
    const rows: AcademicDate[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await table
        .select("title, starts_on, ends_on, date_type, details")
        .order("starts_on")
        .order("title")
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE_SIZE) return rows;
    }
  };
  return Promise.race([
    load(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Date request timed out")), UI_CONSTANTS.datesRequestTimeoutMs),
    ),
  ]);
}

// --- Week / list views + today timeline ---
export interface WeekDay {
  iso: string;
  weekday: number;
  events: AcademicDate[];
  isToday: boolean;
}
/** Monday-first week containing todayIso, events from real rows only. */
export function weekView(rows: AcademicDate[], todayIso: string): WeekDay[] {
  const today = dateByISO(todayIso);
  const monday = plusDays(today, -((today.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const day = plusDays(monday, i);
    const iso = isoDate(day);
    const events = rows.filter((r) => r.starts_on <= iso && (r.ends_on ?? r.starts_on) >= iso);
    return { iso, weekday: day.getUTCDay(), events: sortByPriority(events), isToday: iso === todayIso };
  });
}
export interface ListEntry extends AcademicDate {
  daysAway: number;
  ongoing: boolean;
}
/** Upcoming + ongoing dates, soonest first, no cap. */
export function listView(rows: AcademicDate[], todayIso: string): ListEntry[] {
  return rows
    .filter((r) => (r.ends_on ?? r.starts_on) >= todayIso)
    .sort(
      (a, b) =>
        a.starts_on.localeCompare(b.starts_on) || typePriority(a.date_type) - typePriority(b.date_type),
    )
    .map((r) => ({
      ...r,
      ongoing: r.starts_on <= todayIso,
      daysAway: Math.max(0, differenceInCalendarDays(dateByISO(r.starts_on), dateByISO(todayIso))),
    }));
}
/** Today's entries for the timeline strip; empty means a plain day. */
export function todayTimeline(rows: AcademicDate[], todayIso: string): AcademicDate[] {
  return sortByPriority(
    rows.filter((r) => r.starts_on <= todayIso && (r.ends_on ?? r.starts_on) >= todayIso),
  );
}
