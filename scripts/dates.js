import { supabase } from "./supabase.js";

const calendar = document.querySelector("#leaveCalendar");
const summary = document.querySelector("#leaveSummary");
const note = document.querySelector("#leaveDataNote");
const calendarYearLabel = document.querySelector("#calendarYearLabel");
const calendarYear = new Date().getFullYear() + 1;
const dateByISO = (iso) => new Date(`${iso}T12:00:00Z`);
const isoDate = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
const plusDays = (date, count) => { const next = new Date(date); next.setUTCDate(next.getUTCDate() + count); return next; };
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const weekdayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const dateTooltip = document.createElement("div");
dateTooltip.className = "date-tooltip";
dateTooltip.id = "dateTooltip";
dateTooltip.setAttribute("role", "tooltip");
dateTooltip.hidden = true;
document.body.append(dateTooltip);
let dates = [];
let yearsWithData = new Set();
let loadError = false;
let pinnedTooltip = false;

function showDateTooltip(cell) {
  document.querySelectorAll(".date-day[aria-describedby='dateTooltip']").forEach((other) => {
    if (other !== cell) other.removeAttribute("aria-describedby");
  });
  dateTooltip.textContent = cell.dataset.tooltip || "";
  dateTooltip.hidden = false;
  dateTooltip.dataset.cell = cell.dataset.date;
  cell.setAttribute("aria-describedby", dateTooltip.id);
  const rect = cell.getBoundingClientRect();
  const below = rect.top < 115;
  dateTooltip.classList.toggle("is-below", below);
  const halfWidth = Math.min(dateTooltip.offsetWidth / 2 + 10, innerWidth / 2 - 8);
  dateTooltip.style.left = `${Math.max(halfWidth, Math.min(innerWidth - halfWidth, rect.left + rect.width / 2))}px`;
  dateTooltip.style.top = `${below ? rect.bottom + 8 : rect.top - 8}px`;
}

function hideDateTooltip() {
  pinnedTooltip = false;
  dateTooltip.hidden = true;
  delete dateTooltip.dataset.cell;
  document.querySelectorAll(".date-day[aria-describedby='dateTooltip']").forEach((cell) => cell.removeAttribute("aria-describedby"));
}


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
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((day, index) => {
    const label = document.createElement("span");
    label.className = "date-weekday";
    label.textContent = day;
    label.setAttribute("aria-label", ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][index]);
    grid.append(label);
  });
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const offset = first.getUTCDay();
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
    const cell = document.createElement(events.length ? "button" : "span");
    const eventTypes = new Set(events.map((event) => event.date_type));
    cell.className = `date-day${weekend ? " is-weekend" : ""}${[...eventTypes].map((type) => ` is-${type}`).join("")}`;
    cell.textContent = String(day);
    const accessibleDate = `${weekdayLabel.format(date)}, ${dateLabel.format(date)}`;
    const descriptions = events.map((event) => event.details ? `${event.title}: ${event.details}` : event.title);
    cell.setAttribute("aria-label", events.length ? `${accessibleDate}: ${descriptions.join("; ")}` : accessibleDate);
    if (events.length) {
      const names = descriptions.join("\n");
      cell.type = "button";
      cell.tabIndex = 0;
      cell.dataset.date = key;
      cell.dataset.tooltip = names;
      cell.addEventListener("pointerenter", (event) => {
        if (event.pointerType !== "touch") showDateTooltip(cell);
      });
      cell.addEventListener("pointerleave", () => {
        if (!pinnedTooltip && document.activeElement !== cell) hideDateTooltip();
      });
      cell.addEventListener("focus", () => showDateTooltip(cell));
      cell.addEventListener("blur", () => {
        if (!pinnedTooltip) hideDateTooltip();
      });
      cell.addEventListener("click", () => {
        if (pinnedTooltip && dateTooltip.dataset.cell === key) hideDateTooltip();
        else {
          pinnedTooltip = true;
          showDateTooltip(cell);
        }
      });
    }
    grid.append(cell);
  }
  article.append(grid);
  return article;
}

document.addEventListener("pointerdown", (event) => {
  if (pinnedTooltip && !event.target.closest(".date-day[data-tooltip]")) hideDateTooltip();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !dateTooltip.hidden) hideDateTooltip();
});

function render() {
  calendar.setAttribute("aria-busy", "false");
  const year = calendarYear;
  calendarYearLabel.textContent = String(year);
  const yearRows = dates.filter((item) => item.starts_on.slice(0, 4) === String(year) || (item.ends_on && item.ends_on.slice(0, 4) === String(year)));
  const dateMap = createDateMap(yearRows, year);
  calendar.replaceChildren(...Array.from({ length: 12 }, (_, month) => renderMonth(year, month, dateMap)));
  const holidays = yearRows.filter((item) => item.date_type === "holiday").length;
  const breaks = yearRows.filter((item) => item.date_type === "break").length;
  const academicDates = yearRows.filter((item) => ["exam", "registration", "academic"].includes(item.date_type)).length;
  const otherDates = yearRows.filter((item) => item.date_type === "other").length;
  summary.innerHTML = `<article><span>HOLIDAYS</span><strong>${holidays}</strong></article><article><span>BREAKS</span><strong>${breaks}</strong></article><article><span>ACADEMIC DATES</span><strong>${academicDates}</strong></article><article><span>OTHER DATES</span><strong>${otherDates}</strong></article>`;
  const dataYears = [...yearsWithData].sort((a, b) => a - b);
  note.hidden = !loadError && yearRows.length > 0;
  note.textContent = loadError
    ? "Academic dates could not be loaded. An administrator may need to apply the academic dates migration."
    : `No dates for ${year} have been added yet. The calendar will fill in when ${year} dates are added in Admin.${dataYears.length ? ` Current data covers ${dataYears.join(", ")}.` : ""}`;
}

let result;
try {
  result = await Promise.race([
    supabase.from("academic_dates")
      .select("title, starts_on, ends_on, date_type, details")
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
render();
