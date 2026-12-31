// Pure-logic tests for Home / Laundry / Mess / Bus, ported behaviour
// from legacy home-time.js + share builders. Dates are mocked as UTC
// instants; IST is UTC+5:30, so 02:00Z = 07:30 IST.
// Reference week: Mon 2026-12-28 .. Sun 2027-01-03.
import { describe, expect, it } from "vitest";
import { buildBusShareText, busDaysLabel, leaveBy, nextBuses } from "@/lib/data/bus";
import { DEFAULT_BUS_SCHEDULE, DEFAULT_MESS_MENU } from "@/lib/data/defaults";
import { buildLaundryShareText, formatToken, myTokenStatus } from "@/lib/data/laundry";
import { buildMessShareText, nextMeal, todayMeals } from "@/lib/data/mess";
import { messMenuSchema } from "@/lib/data/schemas";
import { istParts } from "@/lib/data/time";

const timings = DEFAULT_MESS_MENU.timings;
// IST wall time -> Date: subtract 5:30.
const ist = (day: string, time: string) => {
  const [h, m] = time.split(":").map(Number);
  const utcMinutes = h * 60 + m - 330;
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCMinutes(utcMinutes);
  return istParts(date);
};

describe("istParts", () => {
  it("converts a UTC instant to IST day and minute", () => {
    // 2026-12-31T20:00Z is 2027-01-01 01:30 IST (Friday).
    const parts = istParts(new Date("2026-12-31T20:00:00Z"));
    expect(parts.day).toBe(5);
    expect(parts.minuteOfDay).toBe(90);
    expect(parts.date).toBe(1);
    expect(parts.month).toBe(1);
    expect(parts.year).toBe(2027);
  });
});

describe("nextMeal (IST)", () => {
  it("before breakfast on a weekday -> breakfast today", () => {
    const meal = nextMeal(timings, ist("2026-12-28", "06:00")); // Monday
    expect(meal.name).toBe("Breakfast");
    expect(meal.isCurrent).toBe(false);
    expect(meal.dayOffset).toBe(0);
    expect(meal.waitMinutes).toBe(90);
    expect(meal.menuDay).toBe(0);
  });

  it("during lunch -> current with closesIn, never negative", () => {
    const meal = nextMeal(timings, ist("2026-12-28", "13:45"));
    expect(meal.name).toBe("Lunch");
    expect(meal.isCurrent).toBe(true);
    expect(meal.closesIn).toBe(15);
  });

  it("exactly at meal end -> that meal is over", () => {
    const meal = nextMeal(timings, ist("2026-12-28", "14:00"));
    expect(meal.name).toBe("Snacks");
    expect(meal.isCurrent).toBe(false);
  });

  it("after dinner Friday -> Saturday breakfast on weekend timings", () => {
    const meal = nextMeal(timings, ist("2027-01-01", "22:00")); // Friday
    expect(meal.name).toBe("Breakfast");
    expect(meal.dayOffset).toBe(1);
    expect(meal.start).toBe("08:00"); // weekend, not 07:30
    expect(meal.waitMinutes).toBe(600);
    expect(meal.menuDay).toBe(5); // Saturday
  });

  it("after dinner Sunday -> Monday breakfast on weekday timings", () => {
    const meal = nextMeal(timings, ist("2027-01-03", "23:00")); // Sunday
    expect(meal.name).toBe("Breakfast");
    expect(meal.start).toBe("07:30");
    expect(meal.menuDay).toBe(0);
    expect(meal.waitMinutes).toBe(510);
  });

  it("weekend breakfast starts later", () => {
    const meal = nextMeal(timings, ist("2027-01-02", "07:45")); // Saturday
    expect(meal.name).toBe("Breakfast");
    expect(meal.isCurrent).toBe(false);
    expect(meal.waitMinutes).toBe(15);
  });

  it("holiday uses weekend timings on a weekday", () => {
    const meal = nextMeal(timings, ist("2026-12-28", "07:45"), true);
    expect(meal.name).toBe("Breakfast");
    expect(meal.isCurrent).toBe(false); // weekend start 08:00
  });

  it("todayMeals marks current/next/done", () => {
    const meals = todayMeals(DEFAULT_MESS_MENU, ist("2026-12-28", "12:30"));
    expect(meals.map((m) => m.state)).toEqual(["done", "current", "later", "later"]);
    expect(meals[1].items).toBe(DEFAULT_MESS_MENU.meals[1].dailyItems[0]);
  });
});

describe("nextBuses (IST)", () => {
  it("weekday morning -> soonest campus departure first", () => {
    const buses = nextBuses(DEFAULT_BUS_SCHEDULE, ist("2026-12-28", "05:30"), 3);
    expect(buses[0]).toMatchObject({ to: "Raja Park", time: "06:00", waitMinutes: 30 });
    expect(buses.every((b) => b.waitMinutes > 0)).toBe(true);
  });

  it("collapses duplicate Monday entries in the schedule data", () => {
    // Monday 07:00 to Ajmeri Gate appears twice in the legacy data.
    const buses = nextBuses(DEFAULT_BUS_SCHEDULE, ist("2026-12-28", "06:30"), 5);
    const keys = buses.map((b) => `${b.dayOffset}|${b.time}|${b.from}|${b.to}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(buses.filter((b) => b.time === "07:00" && b.to === "Ajmeri Gate")).toHaveLength(1);
  });

  it("a bus at the current minute is already gone, never in the past", () => {
    const buses = nextBuses(DEFAULT_BUS_SCHEDULE, ist("2026-12-28", "06:00"), 1);
    expect(buses[0].time).not.toBe("06:00");
    expect(buses[0].waitMinutes).toBeGreaterThan(0);
  });

  it("after the last weekday bus -> tomorrow, weekend pattern on Saturday", () => {
    const buses = nextBuses(DEFAULT_BUS_SCHEDULE, ist("2027-01-01", "21:30"), 1); // Friday
    expect(buses[0].dayOffset).toBe(1);
    expect(buses[0]).toMatchObject({ to: "Ajmeri Gate", time: "07:00" }); // Saturday
  });

  it("to-campus direction only returns inbound buses", () => {
    const buses = nextBuses(DEFAULT_BUS_SCHEDULE, ist("2026-12-28", "06:30"), 3, "toCampus");
    expect(buses.length).toBeGreaterThan(0);
    expect(buses.every((b) => b.to === "LNMIIT")).toBe(true);
    expect(buses[0].time).toBe("07:00");
  });

  it("leaveBy subtracts the walk buffer and says leave now when due", () => {
    const [next] = nextBuses(DEFAULT_BUS_SCHEDULE, ist("2026-12-28", "09:45"), 1);
    expect(next.time).toBe("10:00");
    expect(leaveBy(next, 10).title).toBe("Leave by 9:50 AM");
    expect(leaveBy(next, 20).title).toBe("Leave now");
  });

  it("busDaysLabel matches legacy wording", () => {
    expect(busDaysLabel([1, 2, 3, 4, 5])).toBe("Monday to Friday");
    expect(busDaysLabel([0, 6])).toBe("Saturday, Sunday & holidays");
    expect(busDaysLabel([5])).toBe("Fridays");
    expect(busDaysLabel([1])).toBe("Monday");
  });

  it("share text lists both directions with the timetable link", () => {
    const text = buildBusShareText(
      DEFAULT_BUS_SCHEDULE,
      ist("2026-12-28", "05:30"),
      "28 December 2026",
      "https://www.thedayboard.me/bus-timings",
    );
    expect(text).toContain("Next buses — 28 December 2026");
    expect(text).toContain("From campus:");
    expect(text).toContain("To campus:");
    expect(text).toContain("Today 6:00 AM · LNMIIT → Raja Park");
    expect(text).toContain("Full timetable: https://www.thedayboard.me/bus-timings");
  });
});

describe("mess share text", () => {
  it("excludes everyday staples, keeps daily items and timings", () => {
    const text = buildMessShareText(
      DEFAULT_MESS_MENU,
      0,
      "Monday",
      "28 December 2026",
      "https://www.thedayboard.me/mess-menu",
    );
    expect(text).toContain("Mess menu — Monday, 28 December 2026");
    expect(text).toContain("*Breakfast* (7:30 AM–9:00 AM)");
    expect(text).toContain(DEFAULT_MESS_MENU.meals[0].dailyItems[0]);
    expect(text).toContain(DEFAULT_MESS_MENU.meals[3].dailyItems[0]);
    for (const meal of DEFAULT_MESS_MENU.meals) {
      expect(text).not.toContain(meal.shared);
    }
    expect(text).toContain("Full menu: https://www.thedayboard.me/mess-menu");
  });

  it("uses weekend timings for Saturday", () => {
    const text = buildMessShareText(DEFAULT_MESS_MENU, 5, "Saturday", "2 January 2027", "u");
    expect(text).toContain("*Breakfast* (8:00 AM–10:00 AM)");
  });
});

describe("laundry token", () => {
  it("formats tokens zero-padded to three digits", () => {
    expect(formatToken(0)).toBe("000");
    expect(formatToken(7)).toBe("007");
    expect(formatToken(142)).toBe("142");
    expect(formatToken(1000)).toBe("1000");
  });

  it("share text is heading, blank line, live link", () => {
    expect(buildLaundryShareText(42, "https://www.thedayboard.me/laundry")).toBe(
      "Laundry is ready up to token #042\n\nCheck live: https://www.thedayboard.me/laundry",
    );
  });

  it("watcher status: unset, waiting, away with progress, ready", () => {
    expect(myTokenStatus(null, 100)).toEqual({ state: "unset" });
    expect(myTokenStatus(142, null)).toEqual({ state: "waiting", myToken: 142 });
    expect(myTokenStatus(142, 100)).toMatchObject({ state: "away", away: 42, progress: 70 });
    expect(myTokenStatus(142, 142)).toMatchObject({ state: "ready" });
    expect(myTokenStatus(142, 200)).toMatchObject({ state: "ready" });
  });
});

describe("schemas", () => {
  it("accepts the built-in menu and rejects a malformed one", () => {
    expect(messMenuSchema.safeParse(DEFAULT_MESS_MENU).success).toBe(true);
    expect(messMenuSchema.safeParse({ meals: [], timings: {} }).success).toBe(false);
    const broken = structuredClone(DEFAULT_MESS_MENU);
    broken.meals[0].dailyItems = ["only one day"];
    expect(messMenuSchema.safeParse(broken).success).toBe(false);
  });
});
