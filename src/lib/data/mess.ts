// Mess menu: pure next-meal logic + share text (ported from legacy
// scripts/home-time.js, scripts/mess-menu-runtime.js, config MESS_MENU)
// and the live fetch (Supabase site_settings mess_menu_data, built-in
// default until it loads — never invented data).
import { DEFAULT_MESS_MENU, MESS_DAYS } from "./defaults";
import { parseStoredJson } from "./json";
import { type MessMenu, type MessTiming, messMenuSchema } from "./schemas";
import { fetchSiteSetting, SITE_SETTING_KEYS } from "./settings";
import { formatTime12, type IstParts, menuDayIndex, toMinutes } from "./time";

export interface NextMeal extends MessTiming {
  isCurrent: boolean;
  /** 0 = today (IST), 1 = tomorrow. */
  dayOffset: 0 | 1;
  /** Minutes until it starts; only when not current. Never negative. */
  waitMinutes?: number;
  /** Minutes until it ends; only when current. */
  closesIn?: number;
  /** Monday-first index into dailyItems for this meal's day. */
  menuDay: number;
}

const periodFor = (day: number, isHoliday: boolean) =>
  isHoliday || day === 0 || day === 6 ? "weekend" : "weekday";

/**
 * Current or next meal in IST. After the last meal this is tomorrow's
 * first meal using tomorrow's period (weekday/weekend), so the answer
 * is never in the past. Holidays use weekend timings; callers pass
 * isHoliday only from known data (legacy rule).
 */
export function nextMeal(timings: MessMenu["timings"], ist: IstParts, isHoliday = false): NextMeal {
  const schedule = timings[periodFor(ist.day, isHoliday)];
  const current = schedule.find(
    (m) => ist.minuteOfDay >= toMinutes(m.start) && ist.minuteOfDay < toMinutes(m.end),
  );
  if (current) {
    return {
      ...current,
      isCurrent: true,
      dayOffset: 0,
      closesIn: toMinutes(current.end) - ist.minuteOfDay,
      menuDay: menuDayIndex(ist.day),
    };
  }
  const upcoming = schedule.find((m) => toMinutes(m.start) > ist.minuteOfDay);
  if (upcoming) {
    return {
      ...upcoming,
      isCurrent: false,
      dayOffset: 0,
      waitMinutes: toMinutes(upcoming.start) - ist.minuteOfDay,
      menuDay: menuDayIndex(ist.day),
    };
  }
  const tomorrow = timings[periodFor((ist.day + 1) % 7, false)][0];
  return {
    ...tomorrow,
    isCurrent: false,
    dayOffset: 1,
    waitMinutes: 1440 - ist.minuteOfDay + toMinutes(tomorrow.start),
    menuDay: menuDayIndex(ist.day, 1),
  };
}

export interface TodayMeal {
  name: string;
  shared: string;
  items: string;
  timing: MessTiming;
  state: "current" | "next" | "done" | "later";
}

/** Today's four meals with timings and current/next state, IST. */
export function todayMeals(menu: MessMenu, ist: IstParts, isHoliday = false): TodayMeal[] {
  const period = periodFor(ist.day, isHoliday);
  const day = menuDayIndex(ist.day);
  const next = nextMeal(menu.timings, ist, isHoliday);
  return menu.meals.map((meal) => {
    const timing = menu.timings[period].find((t) => t.name === meal.name) ?? {
      name: meal.name,
      start: "00:00",
      end: "00:00",
    };
    let state: TodayMeal["state"] = "later";
    if (next.dayOffset === 0 && next.name === meal.name) {
      state = next.isCurrent ? "current" : "next";
    } else if (toMinutes(timing.end) <= ist.minuteOfDay) {
      state = "done";
    }
    return { name: meal.name, shared: meal.shared, items: meal.dailyItems[day], timing, state };
  });
}

/**
 * Share text for today's menu (legacy buildMessShareText): meals with
 * timings and the full-menu link. Everyday staples (`shared`) are
 * deliberately excluded. dayIndex is Monday-first.
 */
export function buildMessShareText(
  menu: MessMenu,
  dayIndex: number,
  dayName: string,
  dateLabel: string,
  url: string,
): string {
  const period = dayIndex >= 5 ? "weekend" : "weekday";
  const lines = [`Mess menu — ${dayName}, ${dateLabel}`, ""];
  for (const meal of menu.meals) {
    const timing = menu.timings[period].find((item) => item.name === meal.name);
    const time = timing ? `${formatTime12(timing.start)}–${formatTime12(timing.end)}` : "";
    lines.push(`*${meal.name}* (${time})`);
    lines.push(meal.dailyItems[dayIndex] || "", "");
  }
  lines.push(`Full menu: ${url}`);
  return lines.join("\n");
}

export function messDayName(dayIndex: number): string {
  return MESS_DAYS[dayIndex] ?? MESS_DAYS[0];
}

export function parseMessMenu(raw: unknown): MessMenu | null {
  const parsed = messMenuSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Live menu from Admin settings. Unset setting -> built-in default
 * (legacy). Invalid stored JSON throws so the query keeps old data
 * and surfaces a refresh error instead of showing wrong food.
 */
export async function fetchMessMenu(): Promise<MessMenu> {
  const value = await fetchSiteSetting(SITE_SETTING_KEYS.messMenuData);
  if (!value) return DEFAULT_MESS_MENU;
  const menu = parseMessMenu(parseStoredJson(value));
  if (!menu) throw new Error("Saved mess menu has an invalid format.");
  return menu;
}

// --- Swipe, own ratings, meal photo (device-local; sync table in migration) ---
export const MESS_RATINGS_KEY = "thedayboard-mess-ratings-v1";
export const MESS_PHOTO_KEY = "thedayboard-mess-photo-v1";
export type MessRatings = Record<string, number>; // "YYYY-MM-DD|Meal" -> 1..5
export function swipeDayDelta(startX: number, endX: number, threshold = 48): -1 | 0 | 1 {
  const dx = endX - startX;
  return dx <= -threshold ? 1 : dx >= threshold ? -1 : 0;
}
export const wrapDayIndex = (day: number) => ((day % 7) + 7) % 7;
export function ratingKey(dateIso: string, meal: string): string {
  return `${dateIso}|${meal}`;
}
export function parseMessRatings(raw: unknown): MessRatings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      ([, v]) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5,
    ),
  ) as MessRatings;
}
export function setMessRating(
  ratings: MessRatings,
  dateIso: string,
  meal: string,
  stars: number,
): MessRatings {
  const next = { ...ratings };
  if (stars >= 1 && stars <= 5) next[ratingKey(dateIso, meal)] = stars;
  else delete next[ratingKey(dateIso, meal)];
  return next;
}
/** Own average for a meal across days rated on this device; null if none. */
export function ownMealAverage(ratings: MessRatings, meal: string): { average: number; days: number } | null {
  const values = Object.entries(ratings)
    .filter(([k]) => k.endsWith(`|${meal}`))
    .map(([, v]) => v);
  return values.length
    ? { average: values.reduce((a, b) => a + b, 0) / values.length, days: values.length }
    : null;
}
export function readMessRatings(): MessRatings {
  try {
    return parseMessRatings(JSON.parse(localStorage.getItem(MESS_RATINGS_KEY) || "{}"));
  } catch {
    return {};
  }
}
export function writeMessRatings(ratings: MessRatings): void {
  try {
    localStorage.setItem(MESS_RATINGS_KEY, JSON.stringify(ratings));
  } catch {}
}
