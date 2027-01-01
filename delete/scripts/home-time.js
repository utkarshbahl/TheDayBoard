// Pure IST (Asia/Kolkata) next-meal / next-bus logic, unit-tested in
// smoke-test.mjs: midnight, last departure/meal, weekend, holiday.
// Holiday rule: bus weekend entries are labelled "Saturday, Sunday &
// holidays" in bus-data, mess uses its weekend timings on holidays;
// callers pass isHoliday from known data only (never invented).
const IST = "Asia/Kolkata";
export function istParts(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: IST, weekday: "short", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { day, minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute) };
}
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export function nextMeal(timings, { day, minuteOfDay }, isHoliday = false) {
  const periodFor = (d, hol) => (hol || d === 0 || d === 6 ? "weekend" : "weekday");
  const schedule = timings[periodFor(day, isHoliday)];
  const current = schedule.find((m) => minuteOfDay >= toMin(m.start) && minuteOfDay < toMin(m.end));
  if (current) return { ...current, isCurrent: true, dayOffset: 0, closesIn: toMin(current.end) - minuteOfDay };
  const upcoming = schedule.find((m) => toMin(m.start) > minuteOfDay);
  if (upcoming) return { ...upcoming, isCurrent: false, dayOffset: 0, waitMinutes: toMin(upcoming.start) - minuteOfDay };
  // After last meal: first meal tomorrow (tomorrow's period, not today's).
  const tomorrow = timings[periodFor((day + 1) % 7, false)][0];
  return { ...tomorrow, isCurrent: false, dayOffset: 1, waitMinutes: 1440 - minuteOfDay + toMin(tomorrow.start) };
}
export function nextBuses(schedule, { day, minuteOfDay }, count = 3, isHoliday = false) {
  const entries = [...schedule.weekday, ...schedule.weekend]
    .filter((e) => e.from === "LNMIIT" && (e.to === "Raja Park" || e.to === "Ajmeri Gate"));
  const out = [];
  for (let offset = 0; offset <= 7 && out.length < count; offset += 1) {
    const d = (day + offset) % 7;
    const dayEntries = entries
      .filter((e) => (offset === 0 && isHoliday ? e.days.includes(0) || e.days.includes(6) : e.days.includes(d)))
      .map((e) => ({ ...e, dayOffset: offset, waitMinutes: offset * 1440 + toMin(e.time) - minuteOfDay }))
      .filter((e) => e.waitMinutes > 0)
      .sort((a, b) => a.waitMinutes - b.waitMinutes);
    for (const e of dayEntries) { if (out.length < count) out.push(e); }
  }
  return out;
}
