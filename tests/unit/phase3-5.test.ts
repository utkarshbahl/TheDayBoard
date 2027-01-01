import { describe, expect, it } from "vitest";
import { attendanceStatus, cgpaTargetPlan, DEFAULT_CURRICULUM, parseAttendance } from "@/lib/data/academics";
import {
  alertDedupeKey,
  DEFAULT_ALERT_PREFS,
  decideAlert,
  inQuietHours,
  parseAlertPrefs,
} from "@/lib/data/alerts";
import { busIcs, makeBusReport, parsePinnedRoute, todayTimeline } from "@/lib/data/bus";
import { type AcademicDate, todayTimeline as datesToday, listView, weekView } from "@/lib/data/dates";
import { DEFAULT_BUS_SCHEDULE } from "@/lib/data/defaults";
import { appendLaundrySample, busyByHour, laundryQrValue } from "@/lib/data/laundry";
import { ownMealAverage, setMessRating, swipeDayDelta, wrapDayIndex } from "@/lib/data/mess";

describe("laundry QR + busy history", () => {
  it("qr carries token only when set", () => {
    expect(laundryQrValue("https://x/laundry", 142)).toBe("https://x/laundry?token=142");
    expect(laundryQrValue("https://x/laundry", null)).toBe("https://x/laundry");
  });
  it("samples append only on movement; busy buckets IST hour", () => {
    let s = appendLaundrySample([], { at: Date.parse("2027-01-01T04:30:00Z"), readyThrough: 10 }); // 10:00 IST
    s = appendLaundrySample(s, { at: Date.parse("2027-01-01T04:40:00Z"), readyThrough: 10 });
    s = appendLaundrySample(s, { at: Date.parse("2027-01-01T05:00:00Z"), readyThrough: 25 }); // 10:30 IST
    expect(s).toHaveLength(2);
    expect(busyByHour(s)).toEqual([{ hour: 10, tokens: 15, observations: 1 }]);
    expect(busyByHour([])).toEqual([]);
  });
});

describe("mess swipe + ratings", () => {
  it("swipe direction and wrap", () => {
    expect(swipeDayDelta(200, 100)).toBe(1);
    expect(swipeDayDelta(100, 200)).toBe(-1);
    expect(swipeDayDelta(100, 120)).toBe(0);
    expect(wrapDayIndex(7)).toBe(0);
    expect(wrapDayIndex(-1)).toBe(6);
  });
  it("own average only from own ratings", () => {
    let r = setMessRating({}, "2027-01-01", "Lunch", 4);
    r = setMessRating(r, "2027-01-02", "Lunch", 2);
    expect(ownMealAverage(r, "Lunch")).toEqual({ average: 3, days: 2 });
    expect(ownMealAverage(r, "Dinner")).toBeNull();
    expect(setMessRating(r, "2027-01-01", "Lunch", 0)["2027-01-01|Lunch"]).toBeUndefined();
  });
});

describe("bus pin/timeline/ics/report", () => {
  it("pin parse rejects junk", () => {
    expect(parsePinnedRoute({ from: "A", to: "B" })).toEqual({ from: "A", to: "B" });
    expect(parsePinnedRoute({ from: "" })).toBeNull();
  });
  it("timeline fades past, marks one next", () => {
    const route = { from: DEFAULT_BUS_SCHEDULE.weekday[0].from, to: DEFAULT_BUS_SCHEDULE.weekday[0].to };
    const day = DEFAULT_BUS_SCHEDULE.weekday[0].days[0];
    const tl = todayTimeline(
      DEFAULT_BUS_SCHEDULE,
      { day, minuteOfDay: 0, year: 2027, month: 1, date: 1 },
      route,
    );
    expect(tl.length).toBeGreaterThan(0);
    expect(tl.filter((e) => e.state === "next")).toHaveLength(1);
    const late = todayTimeline(
      DEFAULT_BUS_SCHEDULE,
      { day, minuteOfDay: 1439, year: 2027, month: 1, date: 1 },
      route,
    );
    expect(late.every((e) => e.state === "past")).toBe(true);
  });
  it("ics is valid-shaped IST event; report trims note", () => {
    const ics = busIcs(
      { time: "09:30", from: "A", to: "B", days: [1], dayOffset: 0, waitMinutes: 5 },
      "2027-01-04",
      new Date("2027-01-01T00:00:00Z"),
    );
    expect(ics).toContain("DTSTART;TZID=Asia/Kolkata:20270104T093000");
    expect(ics).toContain("SUMMARY:Bus A → B");
    expect(makeBusReport("late", { from: "A", to: "B", time: "09:30" }, "  x  ", 1).note).toBe("x");
  });
});

describe("academics target CGPA + attendance", () => {
  it("target plan over remaining credits", () => {
    const plan = cgpaTargetPlan(DEFAULT_CURRICULUM, "CSE", {}, 8.5);
    expect(plan.doneCredits).toBe(0);
    expect(plan.requiredAverage).toBeCloseTo(8.5);
    expect(plan.achievable).toBe(true);
    const impossible = cgpaTargetPlan(
      DEFAULT_CURRICULUM,
      "CSE",
      { _semesterSgpa: { 0: "4.00" } } as never,
      10,
    );
    expect(impossible.achievable).toBe(false);
  });
  it("attendance skip/must-attend math", () => {
    expect(attendanceStatus({ attended: 0, held: 0 }).percent).toBeNull();
    expect(attendanceStatus({ attended: 30, held: 30 }).canSkip).toBe(10);
    expect(attendanceStatus({ attended: 6, held: 10 }).mustAttend).toBe(6); // 12/16=75
    expect(parseAttendance({ X: { attended: 5, held: 3 } })).toEqual({});
  });
});

describe("dates week/list/today", () => {
  const rows: AcademicDate[] = [
    { title: "Break", starts_on: "2027-01-01", ends_on: "2027-01-03", date_type: "break", details: null },
    { title: "Exam", starts_on: "2027-01-06", ends_on: null, date_type: "exam", details: null },
    { title: "Old", starts_on: "2026-12-01", ends_on: null, date_type: "holiday", details: null },
  ];
  it("week is Monday-first containing today", () => {
    const week = weekView(rows, "2027-01-01"); // Friday
    expect(week).toHaveLength(7);
    expect(week[0].iso).toBe("2026-12-28");
    expect(week.find((d) => d.isToday)?.events.map((e) => e.title)).toEqual(["Break"]);
  });
  it("list drops past, flags ongoing; today timeline", () => {
    const list = listView(rows, "2027-01-01");
    expect(list.map((e) => e.title)).toEqual(["Break", "Exam"]);
    expect(list[0].ongoing).toBe(true);
    expect(list[1].daysAway).toBe(5);
    expect(datesToday(rows, "2027-01-02").map((e) => e.title)).toEqual(["Break"]);
    expect(datesToday(rows, "2027-01-04")).toEqual([]);
  });
});

describe("alerts opt-in/quiet/dedupe", () => {
  const noonIst = new Date("2027-01-01T06:30:00Z"); // 12:00 IST
  const nightIst = new Date("2027-01-01T18:00:00Z"); // 23:30 IST
  it("defaults all off; parse only accepts true", () => {
    expect(DEFAULT_ALERT_PREFS.enabled).toEqual({ bus: false, mess: false, dates: false });
    expect(parseAlertPrefs({ enabled: { bus: "yes" } }).enabled.bus).toBe(false);
    expect(parseAlertPrefs(null)).toEqual(DEFAULT_ALERT_PREFS);
  });
  it("quiet wraps midnight IST", () => {
    expect(inQuietHours(23 * 60, DEFAULT_ALERT_PREFS)).toBe(true);
    expect(inQuietHours(6 * 60, DEFAULT_ALERT_PREFS)).toBe(true);
    expect(inQuietHours(12 * 60, DEFAULT_ALERT_PREFS)).toBe(false);
  });
  it("decision gate order", () => {
    const prefs = parseAlertPrefs({ enabled: { bus: true }, leadMinutes: 15 });
    const base = {
      prefs,
      kind: "bus" as const,
      now: noonIst,
      alreadySent: new Set<string>(),
      dedupeKey: alertDedupeKey("u", "bus", "e"),
    };
    expect(decideAlert({ ...base, minutesUntilEvent: 10 }).send).toBe(true);
    expect(decideAlert({ ...base, minutesUntilEvent: 20 }).reason).toBe("too-early");
    expect(decideAlert({ ...base, minutesUntilEvent: -1 }).reason).toBe("too-late");
    expect(decideAlert({ ...base, minutesUntilEvent: 10, now: nightIst }).reason).toBe("quiet");
    expect(
      decideAlert({ ...base, minutesUntilEvent: 10, alreadySent: new Set([base.dedupeKey]) }).reason,
    ).toBe("duplicate");
    expect(decideAlert({ ...base, prefs: DEFAULT_ALERT_PREFS, minutesUntilEvent: 10 }).reason).toBe(
      "opted-out",
    );
  });
});
