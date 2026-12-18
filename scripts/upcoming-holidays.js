import { supabase } from "./supabase.js";

const list = document.querySelector("#upcomingHolidaysList");
const summary = document.querySelector("#upcomingHolidaysSummary");

const todayInIndia = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

function renderHolidays(holidays) {
  if (!list || !summary) return;
  const today = todayInIndia();
  const upcoming = holidays.filter((holiday) => holiday.date >= today);
  const grouped = upcoming.reduce((groups, holiday) => {
    const year = holiday.date.slice(0, 4);
    groups[year] = (groups[year] || 0) + 1;
    return groups;
  }, {});
  summary.textContent = upcoming.length
    ? Object.entries(grouped).map(([year, count]) => `${count} in ${year}`).join(" · ")
    : "No upcoming holidays";
  list.replaceChildren();
  if (!upcoming.length) {
    const empty = document.createElement("li");
    empty.className = "upcoming-holidays-empty";
    empty.textContent = "The holiday list will appear here when dates are added to the academic calendar.";
    list.append(empty);
    return;
  }
  const formatter = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
  upcoming.forEach((holiday) => {
    const item = document.createElement("li");
    const time = document.createElement("time");
    time.dateTime = holiday.date;
    time.textContent = formatter.format(new Date(`${holiday.date}T12:00:00+05:30`));
    const copy = document.createElement("span");
    const name = document.createElement("strong");
    name.textContent = holiday.name;
    copy.append(name);
    if (holiday.note) {
      const note = document.createElement("small");
      note.textContent = holiday.note;
      copy.append(note);
    }
    if (holiday.is_tentative) {
      const tentative = document.createElement("small");
      tentative.className = "holiday-tentative-label";
      tentative.textContent = "Tentative — predicted date";
      copy.append(tentative);
    }
    item.append(time, copy);
    list.append(item);
  });
}

if (list && summary) {
  supabase.from("academic_dates")
    .select("title, starts_on, ends_on, details, date_type, is_tentative")
    .eq("date_type", "holiday")
    .order("starts_on")
    .then(({ data, error }) => {
      if (error) throw error;
      renderHolidays((data || []).map((row) => ({ date: row.starts_on, name: row.title, note: row.details, is_tentative: row.is_tentative })));
    })
    .catch((error) => {
      console.error("Institute holidays could not be loaded.", error);
      renderHolidays([]);
    });
}
