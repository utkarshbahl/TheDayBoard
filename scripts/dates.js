import { TABLES, TIMEOUTS, LIMITS, RPCS, SITE_SETTING_KEYS, ACADEMIC_DATES, DATES } from "./config.js";
import { fetchAllRows } from "./helpers.js?v=20261225-clubannouncementsjamhistory408";
import { supabase } from "./supabase.js";
import { watchTables } from "./live-updates.js";

const calendar = document.querySelector("#leaveCalendar");
const summary = document.querySelector("#leaveSummary");
const note = document.querySelector("#leaveDataNote");
const calendarYearLabel = document.querySelector("#calendarYearLabel");
const calendarDownloadButton = document.querySelector("#datesCalendarDownload");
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
// When several institute dates land on the same day, only the highest
// priority type colours the calendar cell and counts in the summary, so
// overlapping ranges never stack or double-count. Lower priority entries
// are still listed in the day's tooltip, after the primary one. Labels
// and priority are central in ACADEMIC_DATES (scripts/config.js).
const DATE_TYPE_PRIORITY = ACADEMIC_DATES.typePriority;
const DATE_TYPE_LABELS = ACADEMIC_DATES.typeLabels;
const typePriority = (type) => DATE_TYPE_PRIORITY[type] ?? DATE_TYPE_PRIORITY.other;
const sortByPriority = (events) => [...events].sort((a, b) =>
  typePriority(a.date_type) - typePriority(b.date_type) || a.title.localeCompare(b.title));
const primaryEvent = (events) => sortByPriority(events)[0] || null;

let dates = [];
let yearsWithData = new Set();
let loadError = false;
let displayedYearRows = [];
let calendarDownloadEnabled = true;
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
  const below = rect.top < LIMITS.tooltipFlipPx;
  dateTooltip.classList.toggle("is-below", below);
  const halfWidth = Math.min(dateTooltip.offsetWidth / 2 + LIMITS.tooltipHalfPadPx, innerWidth / 2 - LIMITS.tooltipEdgePx);
  dateTooltip.style.left = `${Math.max(halfWidth, Math.min(innerWidth - halfWidth, rect.left + rect.width / 2))}px`;
  dateTooltip.style.top = `${below ? rect.bottom + LIMITS.tooltipGapPx : rect.top - LIMITS.tooltipGapPx}px`;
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
      const dayEvents = map.get(key);
      // The same entry can be added twice (e.g. a range re-entered in
      // Admin); keep one copy per title + type per day.
      if (!dayEvents.some((event) => event.title === row.title && event.date_type === row.date_type)) {
        dayEvents.push(row);
      }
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
    const events = sortByPriority(dateMap.get(key) || []);
    const primary = events[0] || null;
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    const cell = document.createElement(events.length ? "button" : "span");
    // One type per day: the highest priority entry wins the cell colour,
    // and weekend styling only shows when nothing else falls that day.
    const todayKey = new Date().toLocaleDateString("en-CA");
    cell.className = `date-day${primary ? ` is-${primary.date_type}` : weekend ? " is-weekend" : ""}${key === todayKey ? " is-today" : ""}`;
    if (primary) cell.dataset.dateType = primary.date_type;
    cell.textContent = String(day);
    const accessibleDate = `${weekdayLabel.format(date)}, ${dateLabel.format(date)}`;
    const descriptions = events.map((event, index) => {
      const label = DATE_TYPE_LABELS[event.date_type] || DATE_TYPE_LABELS.other;
      const text = event.details ? `${event.title}: ${event.details}` : event.title;
      return index === 0 ? `${label} — ${text}` : `Also ${label.toLowerCase()} — ${text}`;
    });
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
  // Pad to six full weeks so every month box is the same height,
  // whether the month spans five weeks or six.
  for (let blank = offset + days; blank < 42; blank += 1) {
    const empty = document.createElement("span");
    empty.className = "date-day is-empty";
    empty.setAttribute("aria-hidden", "true");
    grid.append(empty);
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

// "Add to my calendar": one all-day VEVENT per displayed-year date row.
// DTEND is exclusive in iCalendar, so it is the day after ends_on (or
// starts_on for single days) to keep ranges inclusive.
const CALENDAR_DOWNLOAD = ACADEMIC_DATES.calendarDownload;
const icsEscape = (value) => String(value ?? "")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r\n|\r|\n/g, "\\n");
const icsDate = (iso) => iso.replaceAll("-", "");
const icsFold = (line) => {
  const chars = Array.from(line);
  if (chars.length <= 75) return line;
  const parts = [chars.slice(0, 75).join("")];
  for (let at = 75; at < chars.length; at += 74) {
    parts.push(` ${chars.slice(at, at + 74).join("")}`);
  }
  return parts.join("\r\n");
};
function buildCalendarIcs(rows, year) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    `PRODID:${CALENDAR_DOWNLOAD.prodId}`,
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(CALENDAR_DOWNLOAD.calendarName.replace("{year}", String(year)))}`,
  ];
  rows.forEach((row, index) => {
    const endExclusive = isoDate(plusDays(dateByISO(row.ends_on || row.starts_on), 1));
    const slug = String(row.title || "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "date";
    const description = [DATE_TYPE_LABELS[row.date_type] || DATE_TYPE_LABELS.other,
      row.details || ""].filter(Boolean).join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${row.starts_on}-${index}-${slug}@${CALENDAR_DOWNLOAD.uidDomain}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(row.starts_on)}`,
      `DTEND;VALUE=DATE:${icsDate(endExclusive)}`,
      `SUMMARY:${icsEscape(row.title)}`,
      `DESCRIPTION:${icsEscape(description)}`,
      "STATUS:CONFIRMED",
      "END:VEVENT",
    );
  });
  lines.push("END:VCALENDAR");
  return `${lines.map(icsFold).join("\r\n")}\r\n`;
}

let calendarDownloadFeedbackTimer = null;
function updateCalendarDownloadButton() {
  if (!calendarDownloadButton) return;
  calendarDownloadButton.hidden = !calendarDownloadEnabled || !displayedYearRows.length;
  if (!calendarDownloadFeedbackTimer) {
    calendarDownloadButton.textContent = CALENDAR_DOWNLOAD.buttonLabel;
  }
}
function showCalendarDownloadFeedback(label) {
  if (!calendarDownloadButton) return;
  calendarDownloadButton.textContent = label;
  clearTimeout(calendarDownloadFeedbackTimer);
  calendarDownloadFeedbackTimer = setTimeout(() => {
    calendarDownloadFeedbackTimer = null;
    updateCalendarDownloadButton();
  }, CALENDAR_DOWNLOAD.feedbackMs);
}
calendarDownloadButton?.addEventListener("click", () => {
  if (!calendarDownloadEnabled || !displayedYearRows.length) return;
  try {
    const blob = new Blob([buildCalendarIcs(displayedYearRows, calendarYear)],
      { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = CALENDAR_DOWNLOAD.fileName.replace("{year}", String(calendarYear));
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), CALENDAR_DOWNLOAD.feedbackMs);
    showCalendarDownloadFeedback(CALENDAR_DOWNLOAD.doneLabel);
    // Count only (no personal data); fire-and-forget on a real download.
    void Promise.resolve(supabase.rpc(RPCS.recordDatesCalendarDownload))
      .catch(() => {});
  } catch {
    showCalendarDownloadFeedback(CALENDAR_DOWNLOAD.failedLabel);
  }
});


// Personal countdown: pin one academic date, plain-text days left
// here and on home. Private (own-only pin); copy central in
// DATES.countdown. Signed-out sees nothing (no sign-in prompt).
const COUNTDOWN = DATES.countdown;
const countdownBox = document.querySelector("#datesCountdown");
const countdownLine = document.querySelector("#datesCountdownLine");
const countdownSelect = document.querySelector("#datesCountdownSelect");
let countdownPin = null;
let countdownEnabled = true;
let countdownSignedIn = false;
const istTodayKey = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const daysBetween = (fromKey, toKey) =>
  Math.round((dateByISO(toKey) - dateByISO(fromKey)) / 86400000);
function countdownDaysText(startsOn) {
  const days = daysBetween(istTodayKey(), startsOn);
  if (days === 0) return COUNTDOWN.today;
  if (days === 1) return COUNTDOWN.tomorrow;
  if (days > 1) return COUNTDOWN.daysLeft.replace("{count}", String(days));
  if (days === -1) return COUNTDOWN.startedOne;
  return COUNTDOWN.started.replace("{count}", String(-days));
}
function renderCountdown() {
  if (!countdownBox) return;
  countdownBox.hidden = !countdownSignedIn || !countdownEnabled;
  if (countdownBox.hidden) return;
  document.querySelector("#datesCountdownHint").textContent = COUNTDOWN.hint;
  document.querySelector("#datesCountdownSelectLabel").textContent =
    COUNTDOWN.selectLabel;
  document.querySelector("#datesCountdownPin").textContent = COUNTDOWN.pinLabel;
  const unpin = document.querySelector("#datesCountdownUnpin");
  unpin.textContent = COUNTDOWN.unpinLabel;
  unpin.hidden = !countdownPin;
  countdownLine.textContent = countdownPin
    ? COUNTDOWN.line
        .replace("{title}", countdownPin.title)
        .replace("{days}", countdownDaysText(countdownPin.startsOn))
    : "";
  if (countdownPin && countdownSelect) {
    countdownSelect.value = countdownPin.academicDateId;
  }
}
function renderCountdownOptions() {
  if (!countdownSelect) return;
  const today = istTodayKey();
  const upcoming = dates
    .filter((row) => row.id && (row.ends_on || row.starts_on) >= today)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on)
      || a.title.localeCompare(b.title));
  const selected = countdownSelect.value;
  countdownSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = COUNTDOWN.selectPlaceholder;
  countdownSelect.append(placeholder);
  upcoming.forEach((row) => {
    const option = document.createElement("option");
    option.value = row.id;
    option.textContent = `${row.title} · ${dateLabel.format(dateByISO(row.starts_on))}`;
    countdownSelect.append(option);
  });
  countdownSelect.value = countdownPin?.academicDateId || selected || "";
  renderCountdown();
}
async function loadCountdown() {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    countdownSignedIn = Boolean(sessionData?.session?.user?.id);
    if (!countdownSignedIn) { renderCountdown(); return; }
    const { data: result, error } = await supabase.rpc(RPCS.myDatesCountdown);
    if (error) throw error;
    countdownEnabled = result?.enabled !== false;
    countdownPin = result?.pin || null;
  } catch (error) {
    console.warn("Countdown pin could not load.", error);
    countdownEnabled = false;
  }
  renderCountdown();
}
document.querySelector("#datesCountdownForm")?.addEventListener(
  "submit", async (event) => {
    event.preventDefault();
    const status = document.querySelector("#datesCountdownStatus");
    const chosen = countdownSelect?.value;
    if (!chosen) { status.textContent = COUNTDOWN.selectPlaceholder; return; }
    const { data: result, error } = await supabase.rpc(
      RPCS.setDatesCountdownPin, { p_academic_date: chosen });
    if (error) { status.textContent = COUNTDOWN.failedLabel; return; }
    countdownPin = result?.pin || null;
    countdownEnabled = result?.enabled !== false;
    status.textContent = COUNTDOWN.pinnedLabel;
    renderCountdown();
  });
document.querySelector("#datesCountdownUnpin")?.addEventListener(
  "click", async () => {
    const status = document.querySelector("#datesCountdownStatus");
    const { error } = await supabase.rpc(
      RPCS.setDatesCountdownPin, { p_academic_date: null });
    if (error) { status.textContent = COUNTDOWN.failedLabel; return; }
    countdownPin = null;
    status.textContent = "";
    renderCountdown();
  });

function render() {
  calendar.setAttribute("aria-busy", "false");
  const year = calendarYear;
  calendarYearLabel.textContent = String(year);
  const yearRows = dates.filter((item) => item.starts_on.slice(0, 4) === String(year) || (item.ends_on && item.ends_on.slice(0, 4) === String(year)));
  displayedYearRows = yearRows;
  updateCalendarDownloadButton();
  const dateMap = createDateMap(yearRows, year);
  calendar.replaceChildren(...Array.from({ length: 12 }, (_, month) => renderMonth(year, month, dateMap)));
  // Count each day once, under its highest priority type only, so a
  // holiday inside a vacation (or an exam on a holiday) is not counted
  // in two buckets.
  const countDays = (types) => [...dateMap.values()].filter((events) => {
    const primary = primaryEvent(events);
    return primary && types.includes(primary.date_type);
  }).length;
  const breaks = countDays(["break"]);
  const holidays = countDays(["holiday"]);
  const academicDates = countDays(["exam", "registration", "academic"]);
  summary.innerHTML = `<article><span>VACATION / BREAK DAYS</span><strong>${breaks}</strong></article><article><span>HOLIDAY DAYS</span><strong>${holidays}</strong></article><article><span>ACADEMIC DAYS</span><strong>${academicDates}</strong></article>`;
  const dataYears = [...yearsWithData].sort((a, b) => a - b);
  note.hidden = !loadError && yearRows.length > 0;
  note.textContent = loadError
    ? "Academic dates could not be loaded. An administrator may need to apply the academic dates migration."
    : `No dates for ${year} have been added yet. The calendar will fill in when ${year} dates are added in Admin.${dataYears.length ? ` Current data covers ${dataYears.join(", ")}.` : ""}`;
}

async function loadDates() {
  // Admin toggle for the calendar download; a missing setting row
  // (pre-migration) means enabled, matching other feature toggles.
  void supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.datesCalendarDownloadEnabled).maybeSingle()
    .then(({ data, error }) => {
      if (!error) {
        calendarDownloadEnabled = data?.value !== "false";
        updateCalendarDownloadButton();
      }
    }, () => {});
  let result;
  try {
    result = await Promise.race([
      fetchAllRows((from, to) => supabase.from(TABLES.academicDates)
        .select("id, title, starts_on, ends_on, date_type, details")
        .order("starts_on").order("title").range(from, to)),
      new Promise((resolve) => setTimeout(() => resolve({ data: null, error: new Error("Date request timed out") }), TIMEOUTS.datesRequestMs)),
    ]);
  } catch (error) {
    result = { data: null, error };
  }
  if (result.error) {
    loadError = true;
    dates = [];
  } else {
    loadError = false;
    dates = result.data || [];
    yearsWithData = new Set(dates.map((item) => Number(item.starts_on.slice(0, 4))));
  }
  render();
  renderCountdownOptions();
}

await loadDates();
void loadCountdown();
void watchTables([TABLES.academicDates], loadDates);
