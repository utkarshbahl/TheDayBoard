// Home dashboard card models: the answer is the biggest text on each
// card (legacy home-dashboard.js). Pure derivations from live data +
// IST now, so they are unit-testable and re-derive every tick.

import { ROUTES } from "@/lib/config/routes";
import { nextBuses } from "./bus";
import { formatToken, myTokenStatus } from "./laundry";
import { nextMeal } from "./mess";
import type { BusSchedule, MessMenu } from "./schemas";
import { formatDuration, formatTime12, type IstParts } from "./time";

export interface HomeCardModel {
  label: string;
  /** The answer, rendered biggest. */
  answer: string;
  detail: string;
  /** Urgent strip text (closing/leaving soon), or null. */
  urgent: string | null;
  href: string;
}

export function laundryCard(readyThrough: number | null, myToken: number | null): HomeCardModel {
  if (readyThrough === null) {
    return {
      label: "Laundry token",
      answer: "Unavailable",
      detail: "Open this page to check again.",
      urgent: null,
      href: ROUTES.laundry,
    };
  }
  const formatted = formatToken(readyThrough);
  const mine = myTokenStatus(myToken, readyThrough);
  let detail = `Ready through token ${formatted}`;
  if (mine.state === "ready") detail = `Your #${formatToken(mine.myToken)} is READY!`;
  if (mine.state === "away") {
    detail = `Your #${formatToken(mine.myToken)} · ${mine.away} away`;
  }
  return {
    label: "Laundry token",
    answer: `Token ${formatted}`,
    detail,
    urgent: mine.state === "ready" ? "Ready for pickup" : null,
    href: ROUTES.laundry,
  };
}

export function mealCard(menu: MessMenu, ist: IstParts): HomeCardModel {
  const meal = nextMeal(menu.timings, ist);
  const menuMeal = menu.meals.find((item) => item.name === meal.name);
  const closing = meal.isCurrent && (meal.closesIn ?? Infinity) <= 15;
  return {
    label: meal.isCurrent ? "Now serving" : "Next meal",
    answer: meal.isCurrent
      ? `${meal.name} till ${formatTime12(meal.end)}`
      : `${meal.name} ${formatDuration(meal.waitMinutes ?? 0)}`,
    detail: [formatTime12(meal.start), menuMeal?.shared, menuMeal?.dailyItems[meal.menuDay]]
      .filter(Boolean)
      .join(" · "),
    urgent: closing ? `Closing soon · ${meal.closesIn} min left` : null,
    href: ROUTES.mess,
  };
}

export function busCard(schedule: BusSchedule, ist: IstParts): HomeCardModel {
  const [next] = nextBuses(schedule, ist, 1, "fromCampus");
  if (!next) {
    return {
      label: "Next bus",
      answer: "Unavailable",
      detail: "Open this page to check again.",
      urgent: null,
      href: ROUTES.bus,
    };
  }
  return {
    label: "Next bus",
    answer: next.waitMinutes < 1 ? "Bus leaving now" : `Bus ${formatDuration(next.waitMinutes)}`,
    detail: `To ${next.to} · ${formatTime12(next.time)}${next.dayOffset ? " · tomorrow" : ""}`,
    urgent: next.waitMinutes <= 10 ? "Leaving soon" : null,
    href: ROUTES.bus,
  };
}
