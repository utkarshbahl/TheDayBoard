import { describe, expect, it } from "vitest";

import { sgpaTargetPlan } from "@/lib/data/academics";
import { type AcademicDate, nextBreak, upcomingLongWeekends } from "@/lib/data/dates";

const courses = [
  { code: "A", course: "Alpha", credits: "4" },
  { code: "B", course: "Beta", credits: "4" },
];

describe("SGPA target simulator", () => {
  it("computes the average needed across ungraded credits", () => {
    // A=10 over 4cr; target 9 over 8cr needs (72-40)/4 = 8.
    const plan = sgpaTargetPlan(courses, { 0: "A" }, 9);
    expect(plan.remainingCredits).toBe(4);
    expect(plan.requiredAverage).toBe(8);
    expect(plan.achievable).toBe(true);
  });

  it("flags an unreachable target honestly", () => {
    const plan = sgpaTargetPlan(courses, { 0: "F" }, 9);
    expect(plan.requiredAverage).toBe(18);
    expect(plan.achievable).toBe(false);
  });
});

const rows: AcademicDate[] = [
  // Friday 2027-01-01? (2027-01-01 is a Friday) joins the weekend.
  { title: "New Year", starts_on: "2027-01-01", ends_on: null, date_type: "holiday", details: null },
  { title: "Exam", starts_on: "2027-01-04", ends_on: null, date_type: "exam", details: null },
  { title: "Midweek", starts_on: "2027-01-06", ends_on: null, date_type: "holiday", details: null },
];

describe("break countdown + long weekends", () => {
  it("finds the next holiday/break, ignoring exams", () => {
    expect(nextBreak(rows, "2026-12-30")?.title).toBe("New Year");
    expect(nextBreak(rows, "2026-12-30")?.daysAway).toBe(2);
  });

  it("extends a Friday holiday into a 3-day long weekend only", () => {
    const weekends = upcomingLongWeekends(rows, "2026-12-30");
    expect(weekends).toEqual([{ title: "New Year", startsOn: "2027-01-01", endsOn: "2027-01-03", days: 3 }]);
  });
});
