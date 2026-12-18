import { supabase } from "./supabase.js";

const yearSelect = document.querySelector("#leaveYear");
const calendar = document.querySelector("#leaveCalendar");
const summary = document.querySelector("#leaveSummary");
const note = document.querySelector("#leaveDataNote");
const typeFilter = document.querySelector("#dateTypeFilter");
const dateByISO = (iso) => new Date(`${iso}T12:00:00Z`);
const isoDate = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
const plusDays = (date, count) => { const next = new Date(date); next.setUTCDate(next.getUTCDate() + count); return next; };
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const weekdayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
let dates = [];
let yearsWithData = new Set();
let loadError = false;


function createDateMap(yearRows, year) {
  const map = new Map();
  yearRows.forEach((row) => {
    const start = dateByISO(row.starts_on);
    const end = row.ends_on ? dateByISO(row.ends_on) : start;
    for (let day = new Date(start); day <= end; day = plusDays(day, 1)) {
      if (day.getUTCFullYear() !== year) continue;
      const key = isoDate(day);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    }
  });
  return map;
}

function renderMonth(year, month, dateMap) {
  const article = document.createElement("article");
  article.className = "date-month";
  const heading = document.createElement("h2");
  heading.textContent = monthLabel.format(new Date(Date.UTC(year, month, 1)));
  article.append(heading);
  const grid = document.createElement("div");
  grid.className = "date-month-grid";
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((day, index) => {
    const label = document.createElement("span");
    label.className = "date-weekday";
    label.textContent = day;
    label.setAttribute("aria-label", ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][index]);
    grid.append(label);
  });
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  for (let blank = 0; blank < offset; blank += 1) {
    const empty = document.createElement("span");
    empty.className = "date-day is-empty";
    grid.append(empty);
  }
  for (let day = 1; day <= days; day += 1) {
    const date = new Date(Date.UTC(year, month, day));
    const key = isoDate(date);
    const events = dateMap.get(key) || [];
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    const cell = document.createElement("span");
    const eventTypes = new Set(events.map((event) => event.date_type));
    cell.className = `date-day${weekend ? " is-weekend" : ""}${[...eventTypes].map((type) => ` is-${type}`).join("")}`;
    cell.textContent = String(day);
    const accessibleDate = `${weekdayLabel.format(date)}, ${dateLabel.format(date)}`;
    cell.setAttribute("aria-label", events.length ? `${accessibleDate}: ${events.map((event) => event.title).join(", ")}` : accessibleDate);
    if (events.length) {
      const names = events.map((event) => event.title).join(", ");
      cell.tabIndex = 0;
      cell.title = names;
    }
    grid.append(cell);
  }
  article.append(grid);
  return article;
}

function render() {
  calendar.setAttribute("aria-busy", "false");
  const year = Number(yearSelect.value);
  const yearRows = dates.filter((item) => item.starts_on.slice(0, 4) === String(year) || (item.ends_on && item.ends_on.slice(0, 4) === String(year)));
  const visibleRows = typeFilter.value === "all" ? yearRows : yearRows.filter((item) => item.date_type === typeFilter.value);
  const dateMap = createDateMap(visibleRows, year);
  calendar.replaceChildren(...Array.from({ length: 12 }, (_, month) => renderMonth(year, month, dateMap)));
  const holidays = yearRows.filter((item) => item.date_type === "holiday").length;
  const breaks = yearRows.filter((item) => item.date_type === "break").length;
  const academicDates = yearRows.filter((item) => ["exam", "registration", "academic"].includes(item.date_type)).length;
  const otherDates = yearRows.filter((item) => item.date_type === "other").length;
  summary.innerHTML = `<article><span>HOLIDAYS</span><strong>${holidays}</strong></article><article><span>BREAKS</span><strong>${breaks}</strong></article><article><span>ACADEMIC DATES</span><strong>${academicDates}</strong></article><article><span>OTHER DATES</span><strong>${otherDates}</strong></article>`;
  const dataYears = [...yearsWithData].sort((a, b) => a - b);
  note.hidden = !loadError && yearRows.length > 0 && (typeFilter.value === "all" || visibleRows.length > 0);
  note.textContent = loadError
    ? "Academic dates could not be loaded. An administrator may need to apply the academic dates migration."
    : yearRows.length > 0
    ? `No ${typeFilter.options[typeFilter.selectedIndex].text.toLowerCase()} found in ${year}.`
    : `No dates for ${year} have been added yet. Once an administrator adds the official list in Admin → Holidays & Dates, this calendar and the Academics holiday list update automatically.${dataYears.length ? ` Current data covers ${dataYears.join(", ")}.` : ""}`;
}

function setupYearPicker() {
  const currentYear = new Date().getFullYear();
  const years = new Set([...yearsWithData, currentYear - 1, currentYear, currentYear + 1, currentYear + 2]);
  [...years].sort((a, b) => a - b).forEach((year) => {
    const option = document.createElement("option");
    option.value = String(year);
    option.textContent = String(year);
    yearSelect.append(option);
  });
  yearSelect.value = String(currentYear + 1);
}

yearSelect.addEventListener("change", render);
typeFilter.addEventListener("change", render);
document.querySelector("#previousYear").addEventListener("click", () => { yearSelect.selectedIndex = Math.max(0, yearSelect.selectedIndex - 1); render(); });
document.querySelector("#nextYear").addEventListener("click", () => { yearSelect.selectedIndex = Math.min(yearSelect.options.length - 1, yearSelect.selectedIndex + 1); render(); });

let result;
try {
  result = await Promise.race([
    supabase.from("academic_dates")
      .select("title, starts_on, ends_on, date_type")
      .order("starts_on").order("title"),
    new Promise((resolve) => setTimeout(() => resolve({ data: null, error: new Error("Date request timed out") }), 8000)),
  ]);
} catch (error) {
  result = { data: null, error };
}
if (result.error) {
  loadError = true;
  dates = [];
} else {
  dates = result.data || [];
  yearsWithData = new Set(dates.map((item) => Number(item.starts_on.slice(0, 4))));
}
setupYearPicker();
render();
