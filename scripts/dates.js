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
let dates = [];
let yearsWithData = new Set();
let loadError = false;
let expandedCell = null;
let pinnedCell = null;

function expandDateCell(cell, pin = false) {
  if (expandedCell === cell) {
    if (pin) pinnedCell = cell;
    return;
  }
  if (expandedCell && expandedCell !== cell) collapseDateCell(expandedCell);
  const rect = cell.getBoundingClientRect();
  expandedCell = cell;
  if (pin) pinnedCell = cell;
  const info = cell.querySelector(".date-cell-info");
  cell.classList.add("is-expanded-origin");
  cell.setAttribute("aria-expanded", "true");
  const card = document.createElement("div");
  card.className = "date-expanded-card";
  card.setAttribute("role", "tooltip");
  card.id = "expandedDateCard";
  cell.setAttribute("aria-describedby", card.id);
  const number = cell.querySelector(".date-cell-number").cloneNode(true);
  const expandedInfo = info.cloneNode(true);
  expandedInfo.hidden = false;
  card.append(number, expandedInfo);
  document.body.append(card);
  const width = card.offsetWidth;
  const height = card.offsetHeight;
  const left = Math.max(12, Math.min(innerWidth - width - 12, rect.left));
  const top = Math.max(8, Math.min(innerHeight - height - 8, rect.top));
  card.style.left = `${left}px`;
  card.style.top = `${Math.max(8, top)}px`;
  card.addEventListener("click", () => { pinnedCell = cell; });
  card.addEventListener("pointerleave", (event) => {
    if (!pinnedCell && document.activeElement !== cell && event.relatedTarget !== cell) collapseDateCell(cell);
  });
}

function collapseDateCell(cell = expandedCell) {
  if (!cell) return;
  cell.classList.remove("is-expanded-origin");
  cell.setAttribute("aria-expanded", "false");
  cell.removeAttribute("aria-describedby");
  document.querySelector(".date-expanded-card")?.remove();
  if (pinnedCell === cell) pinnedCell = null;
  if (expandedCell === cell) expandedCell = null;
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
    const number = document.createElement("span");
    number.className = "date-cell-number";
    number.textContent = String(day);
    cell.append(number);
    const accessibleDate = `${weekdayLabel.format(date)}, ${dateLabel.format(date)}`;
    const descriptions = events.map((event) => event.details ? `${event.title}: ${event.details}` : event.title);
    cell.setAttribute("aria-label", events.length ? `${accessibleDate}: ${descriptions.join("; ")}` : accessibleDate);
    if (events.length) {
      cell.type = "button";
      cell.tabIndex = 0;
      cell.dataset.date = key;
      cell.setAttribute("aria-expanded", "false");
      const info = document.createElement("span");
      info.className = "date-cell-info";
      info.hidden = true;
      const dateHeading = document.createElement("strong");
      dateHeading.className = "date-cell-info-date";
      dateHeading.textContent = accessibleDate;
      info.append(dateHeading);
      events.forEach((event) => {
        const item = document.createElement("span");
        item.className = "date-cell-info-event";
        const title = document.createElement("b");
        title.textContent = event.title;
        item.append(title);
        if (event.details) {
          const details = document.createElement("small");
          details.textContent = event.details;
          item.append(details);
        }
        info.append(item);
      });
      cell.append(info);
      cell.addEventListener("pointerenter", (event) => {
        if (event.pointerType !== "touch") expandDateCell(cell);
      });
      cell.addEventListener("pointerleave", () => {
        if (!pinnedCell && document.activeElement !== cell && !document.querySelector(".date-expanded-card")?.matches(":hover")) collapseDateCell(cell);
      });
      cell.addEventListener("focus", () => expandDateCell(cell));
      cell.addEventListener("blur", () => {
        if (!pinnedCell) collapseDateCell(cell);
      });
      cell.addEventListener("click", () => {
        if (pinnedCell === cell) collapseDateCell(cell);
        else expandDateCell(cell, true);
      });
    }
    grid.append(cell);
  }
  article.append(grid);
  return article;
}

document.addEventListener("pointerdown", (event) => {
  if (pinnedCell && !event.target.closest(".date-day.is-expanded-origin, .date-expanded-card")) collapseDateCell(pinnedCell);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && expandedCell) collapseDateCell(expandedCell);
});

function render() {
  calendar.setAttribute("aria-busy", "false");
  const year = calendarYear;
  calendarYearLabel.textContent = String(year);
  const yearRows = dates.filter((item) => item.starts_on.slice(0, 4) === String(year) || (item.ends_on && item.ends_on.slice(0, 4) === String(year)));
  const dateMap = createDateMap(yearRows, year);
  calendar.replaceChildren(...Array.from({ length: 12 }, (_, month) => renderMonth(year, month, dateMap)));
  const countDays = (types) => [...dateMap.values()].filter((events) => events.some((event) => types.includes(event.date_type))).length;
  const holidays = countDays(["holiday"]);
  const breaks = countDays(["break"]);
  const academicDates = countDays(["exam", "registration", "academic"]);
  const otherDates = countDays(["other"]);
  summary.innerHTML = `<article><span>HOLIDAY DAYS</span><strong>${holidays}</strong></article><article><span>BREAK DAYS</span><strong>${breaks}</strong></article><article><span>ACADEMIC DAYS</span><strong>${academicDates}</strong></article><article><span>OTHER DAYS</span><strong>${otherDates}</strong></article>`;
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
