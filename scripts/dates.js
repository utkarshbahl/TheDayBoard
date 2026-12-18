import { supabase } from "./supabase.js";

const yearSelect = document.querySelector("#leaveYear");
const calendar = document.querySelector("#leaveCalendar");
const summary = document.querySelector("#leaveSummary");
const note = document.querySelector("#leaveDataNote");
const longWeekendList = document.querySelector("#longWeekendList");
const bridgeList = document.querySelector("#bridgeList");
const selectedHoliday = document.querySelector("#selectedHoliday");
const typeFilter = document.querySelector("#dateTypeFilter");
const dateByISO = (iso) => new Date(`${iso}T12:00:00Z`);
const isoDate = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
const plusDays = (date, count) => { const next = new Date(date); next.setUTCDate(next.getUTCDate() + count); return next; };
const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const weekdayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
let dates = [];
let yearsWithData = new Set();

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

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
  ["M", "T", "W", "T", "F", "S", "S"].forEach((day, index) => {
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
    const cell = document.createElement(events.length ? "button" : "span");
    cell.className = `date-day${weekend ? " is-weekend" : ""}${events.some((event) => event.date_type === "holiday") ? " is-holiday" : ""}${events.some((event) => event.date_type === "break") ? " is-break" : ""}${events.some((event) => !["holiday", "break"].includes(event.date_type)) ? " has-event" : ""}${events.some((event) => event.is_tentative) ? " is-tentative" : ""}`;
    cell.textContent = String(day);
    if (events.length) {
      const names = events.map((event) => event.title).join(", ");
      cell.type = "button";
      cell.title = names;
      cell.setAttribute("aria-label", `${weekdayLabel.format(date)}, ${dateLabel.format(date)}: ${names}`);
      cell.addEventListener("click", () => showDateDetails(key, events));
    } else {
      cell.setAttribute("aria-hidden", "true");
    }
    grid.append(cell);
  }
  article.append(grid);
  return article;
}

function showDateDetails(key, events) {
  selectedHoliday.replaceChildren();
  const date = document.createElement("strong");
  date.textContent = dateLabel.format(dateByISO(key));
  selectedHoliday.append(date);
  events.forEach((event) => {
    const item = document.createElement("span");
    item.className = "selected-date-item";
    const title = document.createElement("b");
    title.textContent = `${event.title} · ${event.date_type}`;
    item.append(title);
    if (event.is_tentative) {
      const tentative = document.createElement("small");
      tentative.className = "date-tentative-note";
      tentative.textContent = "Tentative date — not yet officially confirmed.";
      item.append(tentative);
    }
    if (event.details) {
      const details = document.createElement("small");
      details.textContent = event.details;
      item.append(details);
    }
    if (event.source_url) {
      const link = document.createElement("a");
      link.href = event.source_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Source";
      item.append(link);
    }
    selectedHoliday.append(item);
  });
}

function rangeLabel(start, end) {
  const first = dateByISO(start);
  const last = dateByISO(end);
  if (start.slice(0, 7) === end.slice(0, 7)) return `${dateLabel.format(first)}–${dateLabel.format(last)} ${first.getUTCFullYear()}`;
  return `${dateLabel.format(first)} ${first.getUTCFullYear()}–${dateLabel.format(last)} ${last.getUTCFullYear()}`;
}

function renderBreaks(yearRows, year, dateMap) {
  const off = new Set();
  dateMap.forEach((events, key) => {
    if (events.some((event) => ["holiday", "break"].includes(event.date_type))) off.add(key);
  });
  const runs = [];
  let runStart = null;
  let previous = null;
  for (let day = 0; day < (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000; day += 1) {
    const date = new Date(Date.UTC(year, 0, 1 + day));
    const key = isoDate(date);
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    const isOff = weekend || off.has(key);
    if (isOff && runStart === null) runStart = key;
    if (!isOff && runStart !== null && previous) {
      const count = (dateByISO(previous) - dateByISO(runStart)) / 86400000 + 1;
      const containsHoliday = [...off].some((holiday) => holiday >= runStart && holiday <= previous && dateMap.get(holiday)?.some((event) => event.date_type === "holiday"));
      if (count >= 3 && count <= 9 && containsHoliday) runs.push({ start: runStart, end: previous, length: count, tentative: [...off].some((holiday) => holiday >= runStart && holiday <= previous && dateMap.get(holiday)?.some((event) => event.date_type === "holiday" && event.is_tentative)) });
      runStart = null;
    }
    previous = isOff ? key : null;
  }
  if (runStart && previous) {
    const count = (dateByISO(previous) - dateByISO(runStart)) / 86400000 + 1;
    const containsHoliday = [...off].some((holiday) => holiday >= runStart && holiday <= previous && dateMap.get(holiday)?.some((event) => event.date_type === "holiday"));
    if (count >= 3 && count <= 9 && containsHoliday) runs.push({ start: runStart, end: previous, length: count, tentative: [...off].some((holiday) => holiday >= runStart && holiday <= previous && dateMap.get(holiday)?.some((event) => event.date_type === "holiday" && event.is_tentative)) });
  }

  const suggestions = [];
  const addSuggestion = (holiday, leaveDays, start, end) => {
    if (leaveDays.some((day) => [0, 6].includes(day.getUTCDay()) || off.has(isoDate(day)))) return;
    suggestions.push({
      holiday: holiday.title, isTentative: holiday.is_tentative, leaveDays: leaveDays.map(isoDate), start: isoDate(start), end: isoDate(end),
      totalDays: (end - start) / 86400000 + 1,
    });
  };
  yearRows.filter((event) => event.date_type === "holiday").forEach((event) => {
    const holiday = dateByISO(event.starts_on);
    const weekday = holiday.getUTCDay();
    if (weekday === 2) addSuggestion(event, [plusDays(holiday, -1)], plusDays(holiday, -3), holiday);
    if (weekday === 4) addSuggestion(event, [plusDays(holiday, 1)], holiday, plusDays(holiday, 3));
    if (weekday === 3) {
      addSuggestion(event, [plusDays(holiday, -2), plusDays(holiday, -1)], plusDays(holiday, -4), holiday);
      addSuggestion(event, [plusDays(holiday, 1), plusDays(holiday, 2)], holiday, plusDays(holiday, 4));
    }
  });
  const uniqueSuggestions = [...new Map(suggestions.map((item) => [`${item.start}:${item.end}:${item.leaveDays.join(",")}`, item])).values()]
    .filter((item) => item.start.slice(0, 4) === String(year) && item.end.slice(0, 4) === String(year));
  const sortedRuns = runs.sort((a, b) => b.length - a.length || a.start.localeCompare(b.start));

  longWeekendList.replaceChildren();
  if (!sortedRuns.length) longWeekendList.innerHTML = '<p class="date-empty">No holiday-connected long weekends in this year's date list.</p>';
  sortedRuns.forEach((item) => {
    const card = document.createElement("article");
    card.className = "date-break-card";
    card.innerHTML = `<strong>${rangeLabel(item.start, item.end)}</strong><span>${item.length} consecutive days off · no leave days${item.tentative ? " · based on tentative dates" : ""}</span>`;
    longWeekendList.append(card);
  });

  bridgeList.replaceChildren();
  if (!uniqueSuggestions.length) bridgeList.innerHTML = '<p class="date-empty">No one or two-day leave bridges found for this year.</p>';
  uniqueSuggestions.forEach((item) => {
    const card = document.createElement("article");
    card.className = "date-break-card";
    const leaveLabels = item.leaveDays.map((day) => `${weekdayLabel.format(dateByISO(day))}, ${dateLabel.format(dateByISO(day))}`).join(" & ");
    card.innerHTML = `<strong>${rangeLabel(item.start, item.end)}</strong><span>Take ${item.leaveDays.length} leave day${item.leaveDays.length === 1 ? "" : "s"} (${leaveLabels}) · ${item.totalDays} days away${item.isTentative ? " · tentative" : ""}</span><small>Includes ${escapeHtml(item.holiday)}</small>`;
    bridgeList.append(card);
  });
  return { longWeekends: sortedRuns.length, bridgeSuggestions: uniqueSuggestions.length };
}

function render() {
  const year = Number(yearSelect.value);
  const yearRows = dates.filter((item) => item.starts_on.slice(0, 4) === String(year) || (item.ends_on && item.ends_on.slice(0, 4) === String(year)));
  const visibleRows = typeFilter.value === "all" ? yearRows : yearRows.filter((item) => item.date_type === typeFilter.value);
  const allDateMap = createDateMap(yearRows, year);
  const dateMap = createDateMap(visibleRows, year);
  calendar.replaceChildren(...Array.from({ length: 12 }, (_, month) => renderMonth(year, month, dateMap)));
  const counts = renderBreaks(yearRows, year, allDateMap);
  const holidays = yearRows.filter((item) => item.date_type === "holiday").length;
  const breaks = yearRows.filter((item) => item.date_type === "break").length;
  const tentativeCount = yearRows.filter((item) => item.is_tentative).length;
  summary.innerHTML = `<article><span>HOLIDAYS</span><strong>${holidays}</strong></article><article><span>LONG WEEKENDS</span><strong>${counts.longWeekends}</strong></article><article><span>ACADEMIC BREAKS</span><strong>${breaks}</strong></article><article><span>LEAVE IDEAS</span><strong>${counts.bridgeSuggestions}</strong></article><article><span>TENTATIVE</span><strong>${tentativeCount}</strong></article>`;
  const dataYears = [...yearsWithData].sort((a, b) => a - b);
  note.hidden = yearRows.length > 0 && (typeFilter.value === "all" || visibleRows.length > 0);
  note.textContent = yearRows.length > 0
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

const { data, error } = await supabase.from("academic_dates")
  .select("id, title, starts_on, ends_on, date_type, details, source_url, is_tentative")
  .order("starts_on").order("title");
if (error) {
  note.hidden = false;
  note.textContent = "Academic dates could not be loaded. An administrator may need to apply the academic dates migration.";
  calendar.replaceChildren();
} else {
  dates = data || [];
  yearsWithData = new Set(dates.map((item) => Number(item.starts_on.slice(0, 4))));
  setupYearPicker();
  render();
}
