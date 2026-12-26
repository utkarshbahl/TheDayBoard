import { TABLES, TIMEOUTS, LIMITS, RPCS, SITE_SETTING_KEYS, ACADEMIC_DATES, DATES } from "./config.js";
import { fetchAllRows, icsEscape, icsDate, icsFold } from "./helpers.js?v=20261226-groupmealsearchgrouptripstatus726";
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
let copyEventEnabled = true;
let copyMonthEnabled = true;
let typeFilterEnabled = true;
let typeFilter = DATES.typeFilter.allId;
let pinnedTooltip = false;

const COPY_EVENT = DATES.copyEvent;
let copyEventFeedbackTimer = null;
function showDateTooltip(cell) {
  document.querySelectorAll(".date-day[aria-describedby='dateTooltip']").forEach((other) => {
    if (other !== cell) other.removeAttribute("aria-describedby");
  });
  const tooltipText = document.createElement("span");
  tooltipText.textContent = cell.dataset.tooltip || "";
  const parts = [tooltipText];
  // Copy event text (DATES.copyEvent): shown once the tooltip is
  // pinned by tapping the day, so hover tooltips stay untouched.
  if (copyEventEnabled && pinnedTooltip) {
    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "date-tooltip-copy";
    copyButton.textContent = COPY_EVENT.buttonLabel;
    copyButton.addEventListener("click", async () => {
      const text = COPY_EVENT.line
        .replace("{date}", cell.dataset.copyDate || "")
        .replace("{event}", (cell.dataset.tooltip || "")
          .split("\n").join("; "));
      try {
        await navigator.clipboard.writeText(text);
        copyButton.textContent = COPY_EVENT.copiedLabel;
        // Count only (never which date); fire-and-forget.
        void Promise.resolve(supabase.rpc(RPCS.recordDatesCopyEvent))
          .catch(() => {});
      } catch {
        copyButton.textContent = COPY_EVENT.failedLabel;
      }
      clearTimeout(copyEventFeedbackTimer);
      copyEventFeedbackTimer = setTimeout(() => {
        copyButton.textContent = COPY_EVENT.buttonLabel;
      }, COPY_EVENT.feedbackMs);
    });
    parts.push(copyButton);
  }
  dateTooltip.replaceChildren(...parts);
  dateTooltip.classList.toggle("is-pinned", pinnedTooltip);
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
  dateTooltip.classList.remove("is-pinned");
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

function renderMonth(year, month, dateMap, monthRows = []) {
  const article = document.createElement("article");
  article.className = "date-month";
  const heading = document.createElement("h2");
  heading.textContent = monthLabel.format(new Date(Date.UTC(year, month, 1)));
  article.append(heading);
  // Copy month events (DATES.copyMonth): copies the events shown
  // in this month (type filter already applied to monthRows).
  // Clipboard only; only a count of copies is recorded.
  if (copyMonthEnabled && monthRows.length) {
    const copyMonthButton = document.createElement("button");
    copyMonthButton.type = "button";
    copyMonthButton.className = "dates-type-filter-choice";
    copyMonthButton.textContent = DATES.copyMonth.buttonLabel;
    let copyMonthTimer = null;
    copyMonthButton.addEventListener("click", async () => {
      const M = DATES.copyMonth;
      const lines = [M.heading
        .replace("{month}", heading.textContent)
        .replace("{year}", String(year))];
      [...monthRows].sort((a, b) =>
        a.starts_on.localeCompare(b.starts_on)
        || a.title.localeCompare(b.title)).forEach((row) => {
        const type = DATE_TYPE_LABELS[row.date_type]
          || DATE_TYPE_LABELS.other;
        const event = row.details
          ? `${row.title}: ${row.details}` : row.title;
        lines.push(row.ends_on && row.ends_on !== row.starts_on
          ? M.rangeLine
              .replace("{start}", dateLabel.format(dateByISO(row.starts_on)))
              .replace("{end}", dateLabel.format(dateByISO(row.ends_on)))
              .replace("{event}", event).replace("{type}", type)
          : M.line
              .replace("{date}", dateLabel.format(dateByISO(row.starts_on)))
              .replace("{event}", event).replace("{type}", type));
      });
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        copyMonthButton.textContent = M.copiedLabel;
        void Promise.resolve(supabase.rpc(RPCS.recordDatesCopyMonth))
          .catch(() => {});
      } catch {
        copyMonthButton.textContent = M.failedLabel;
      }
      clearTimeout(copyMonthTimer);
      copyMonthTimer = setTimeout(() => {
        copyMonthButton.textContent = M.buttonLabel;
      }, M.feedbackMs);
    });
    article.append(copyMonthButton);
  }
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
      cell.dataset.copyDate = `${weekdayLabel.format(date)}, ${dateLabel.format(date)} ${year}`;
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
  if (pinnedTooltip && !event.target.closest(".date-day[data-tooltip]")
      && !event.target.closest("#dateTooltip")) hideDateTooltip();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !dateTooltip.hidden) hideDateTooltip();
});

// "Add to my calendar": one all-day VEVENT per displayed-year date row.
// DTEND is exclusive in iCalendar, so it is the day after ends_on (or
// starts_on for single days) to keep ranges inclusive.
const CALENDAR_DOWNLOAD = ACADEMIC_DATES.calendarDownload;
// icsEscape / icsDate / icsFold are shared from helpers.js.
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



// Personal academic calendar planner (DATES.planner): own
// important dates merged month by month with the official
// Dates, a countdown to each, edit/delete of your own and an
// .ics download of your own dates. Private own-only RPCs;
// signed-out sees nothing (no sign-in prompt); off hides it.
// Pure builders (unit-tested by extraction).
const PLANNER = DATES.planner ?? {};
const plannerEl = document.querySelector("#datesPlanner");
let plannerOwn = [];
let plannerSummary = null;
let plannerLoaded = false;
let plannerFailed = false;
let plannerCounted = false;
let plannerEditingId = null;
let plannerStatus = "";
let plannerIcsFeedback = "";
let plannerCopyEnabled = true;
let plannerCopyFeedback = "";
let plannerDraft = { title: "", date: "", type: "", note: "" };
const escapePlannerHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const plannerTypeLabel = (id) =>
  (PLANNER.types ?? []).find((type) => type.id === id)?.label ?? id;
function plannerDaysText(startsOn, todayKey) {
  const days = daysBetween(todayKey, startsOn);
  if (days === 0) return PLANNER.today;
  if (days === 1) return PLANNER.tomorrow;
  if (days > 1) return PLANNER.daysLeft.replace("{count}", String(days));
  if (days === -1) return PLANNER.startedOne;
  return PLANNER.started.replace("{count}", String(-days));
}
function buildPlannerSummaryLines(summary, todayKey) {
  if (!summary || !summary.total) return [];
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  const lines = [fill(PLANNER.summaryLine, {
    total: summary.total ?? 0, upcoming: summary.upcoming ?? 0,
    thisMonth: summary.thisMonth ?? 0 })];
  if (summary.nextTitle && summary.nextDate) {
    lines.push(fill(PLANNER.nextLine, {
      title: summary.nextTitle,
      countdown: plannerDaysText(summary.nextDate, todayKey) }));
  }
  return lines;
}
// Copy my dates (DATES.planner.copy): upcoming own dates
// only, soonest first, plain text for the clipboard. Pure
// builder (unit-tested by extraction).
function buildPlannerCopyText(own, todayKey) {
  const COPY = PLANNER.copy ?? {};
  const upcoming = (own ?? [])
    .filter((item) => item.date >= todayKey)
    .sort((a, b) => a.date.localeCompare(b.date)
      || a.title.localeCompare(b.title));
  const lines = [COPY.heading];
  for (const item of upcoming) {
    lines.push((COPY.line ?? "")
      .replace("{date}", item.date)
      .replace("{title}", item.title)
      .replace("{kind}", plannerTypeLabel(item.type))
      .replace("{countdown}",
        plannerDaysText(item.date, todayKey)));
    if (item.note) lines.push((COPY.noteLine ?? "")
      .replace("{note}", item.note));
  }
  return { text: lines.join("\n"), count: upcoming.length };
}
// Merge upcoming official dates with upcoming own dates into
// month groups, soonest first; own entries keep their id so
// they can be edited/deleted, official ones are read-only.
function buildPlannerMerged(official, own, todayKey) {
  const entries = [];
  for (const row of official ?? []) {
    if ((row.ends_on || row.starts_on) < todayKey) continue;
    entries.push({
      date: row.starts_on < todayKey ? todayKey : row.starts_on,
      title: row.title, own: false, id: null,
      kind: DATE_TYPE_LABELS[row.date_type] || DATE_TYPE_LABELS.other,
      note: row.details ?? "",
    });
  }
  for (const item of own ?? []) {
    if (item.date < todayKey) continue;
    entries.push({
      date: item.date, title: item.title, own: true, id: item.id,
      kind: plannerTypeLabel(item.type), note: item.note ?? "",
    });
  }
  entries.sort((a, b) => a.date.localeCompare(b.date)
    || Number(b.own) - Number(a.own)
    || a.title.localeCompare(b.title));
  const groups = [];
  for (const entry of entries) {
    const monthKey = entry.date.slice(0, 7);
    let group = groups[groups.length - 1];
    if (!group || group.monthKey !== monthKey) {
      group = { monthKey, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}
function buildPlannerIcs(own) {
  const ICS = PLANNER.ics ?? {};
  const stamp = new Date().toISOString()
    .replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    `PRODID:${ICS.prodId}`,
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(ICS.calendarName)}`,
  ];
  [...(own ?? [])]
    .sort((a, b) => a.date.localeCompare(b.date)
      || a.title.localeCompare(b.title))
    .forEach((item, index) => {
      const endExclusive = isoDate(plusDays(dateByISO(item.date), 1));
      const slug = String(item.title || "").toLowerCase()
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "date";
      const description = [plannerTypeLabel(item.type), item.note || ""]
        .filter(Boolean).join("\n");
      lines.push(
        "BEGIN:VEVENT",
        `UID:${item.date}-${index}-${slug}@${ICS.uidDomain}`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(item.date)}`,
        `DTEND;VALUE=DATE:${icsDate(endExclusive)}`,
        `SUMMARY:${icsEscape(item.title)}`,
        `DESCRIPTION:${icsEscape(description)}`,
        "STATUS:CONFIRMED",
        "END:VEVENT",
      );
    });
  lines.push("END:VCALENDAR");
  return `${lines.map(icsFold).join("\r\n")}\r\n`;
}
function plannerEntryHtml(entry, todayKey) {
  const line = PLANNER.entryLine
    .replace("{date}", `${weekdayLabel.format(dateByISO(entry.date))}, ${dateLabel.format(dateByISO(entry.date))}`)
    .replace("{title}", entry.title)
    .replace("{kind}", `${entry.own ? PLANNER.ownLabel : PLANNER.officialLabel} · ${entry.kind}`)
    .replace("{countdown}", plannerDaysText(entry.date, todayKey));
  const actions = entry.own
    ? ` <button type="button" class="dates-type-filter-choice" data-planner-edit="${escapePlannerHtml(entry.id)}">${PLANNER.editLabel}</button> <button type="button" class="dates-type-filter-choice" data-planner-delete="${escapePlannerHtml(entry.id)}">${PLANNER.removeLabel}</button>`
    : "";
  const note = entry.note
    ? ` <span class="dates-planner-note">${escapePlannerHtml(entry.note)}</span>` : "";
  return `<li>${escapePlannerHtml(line)}${note}${actions}</li>`;
}
function renderPlanner() {
  if (!plannerEl || plannerEl.hidden) return;
  const head = `<h2 class="dates-planner-title">${PLANNER.title}</h2>
    <p class="dates-countdown-hint">${PLANNER.intro}</p>`;
  if (!plannerLoaded && !plannerFailed) {
    plannerEl.innerHTML = `${head}<p class="dates-countdown-hint">${PLANNER.loading}</p>`;
    return;
  }
  if (plannerFailed && !plannerLoaded) {
    plannerEl.innerHTML = `${head}<p class="dates-countdown-hint">${PLANNER.unavailable}</p>`;
    return;
  }
  const todayKey = istTodayKey();
  const summary = buildPlannerSummaryLines(plannerSummary, todayKey)
    .map((line) => `<p class="dates-countdown-hint">${escapePlannerHtml(line)}</p>`).join("");
  const typeOptions = (PLANNER.types ?? []).map((type) =>
    `<option value="${escapePlannerHtml(type.id)}"${type.id === (plannerDraft.type || PLANNER.types[0].id) ? " selected" : ""}>${escapePlannerHtml(type.label)}</option>`).join("");
  const groups = buildPlannerMerged(dates, plannerOwn, todayKey);
  const merged = groups.length
    ? groups.map((group) => {
        const [year, month] = group.monthKey.split("-").map(Number);
        const heading = PLANNER.monthHeading
          .replace("{month}", monthLabel.format(new Date(Date.UTC(year, month - 1, 1))))
          .replace("{year}", String(year));
        return `<h3 class="dates-planner-month">${escapePlannerHtml(heading)}</h3>
          <ul class="dates-planner-list">${group.entries
            .map((entry) => plannerEntryHtml(entry, todayKey)).join("")}</ul>`;
      }).join("")
    : `<p class="dates-countdown-hint">${PLANNER.emptyMerged}</p>`;
  const earlier = plannerOwn.filter((item) => item.date < todayKey)
    .sort((a, b) => b.date.localeCompare(a.date)
      || a.title.localeCompare(b.title));
  const earlierHtml = earlier.length
    ? `<h3 class="dates-planner-month">${PLANNER.earlierTitle}</h3>
       <ul class="dates-planner-list">${earlier.map((item) =>
         plannerEntryHtml({ date: item.date, title: item.title, own: true,
           id: item.id, kind: plannerTypeLabel(item.type),
           note: item.note ?? "" }, todayKey)).join("")}</ul>`
    : "";
  const upcomingOwn = plannerOwn.filter(
    (item) => item.date >= todayKey);
  const copyButton = plannerCopyEnabled && PLANNER.copy
      && upcomingOwn.length
    ? ` <button type="button" class="calendar-link" id="plannerCopy">${escapePlannerHtml(plannerCopyFeedback || PLANNER.copy.buttonLabel)}</button>` : "";
  const icsButton = plannerOwn.length
    ? `<p class="dates-calendar-download"><button type="button" class="calendar-link" id="plannerIcs">${escapePlannerHtml(plannerIcsFeedback || PLANNER.ics.buttonLabel)}</button>${copyButton}</p>` : "";
  plannerEl.innerHTML = `${head}${summary}${icsButton}
    <form id="plannerForm" class="dates-planner-form">
      <label>${PLANNER.titleLabel}<input id="plannerTitle" type="text" maxlength="${PLANNER.titleMax}" placeholder="${escapePlannerHtml(PLANNER.titlePlaceholder)}" autocomplete="off" value="${escapePlannerHtml(plannerDraft.title)}"></label>
      <label>${PLANNER.dateLabel}<input id="plannerDate" type="date" value="${escapePlannerHtml(plannerDraft.date || todayKey)}"></label>
      <label>${PLANNER.typeLabel}<select id="plannerType">${typeOptions}</select></label>
      <label>${PLANNER.noteLabel}<input id="plannerNote" type="text" maxlength="${PLANNER.noteMax}" placeholder="${escapePlannerHtml(PLANNER.notePlaceholder)}" autocomplete="off" value="${escapePlannerHtml(plannerDraft.note)}"></label>
      <button type="submit" class="calendar-link" id="plannerAdd">${plannerEditingId ? PLANNER.saveChanges : PLANNER.addLabel}</button>
      ${plannerEditingId ? `<button type="button" class="calendar-link" id="plannerCancel">${PLANNER.cancelEdit}</button>` : ""}
    </form>
    <p class="dates-countdown-status" role="status">${escapePlannerHtml(plannerStatus)}</p>
    ${plannerOwn.length ? "" : `<p class="dates-countdown-hint">${PLANNER.emptyOwn}</p>`}
    ${merged}${earlierHtml}`;
}
async function refreshPlanner() {
  try {
    const { data: copySetting, error: copyError } = await supabase
      .from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.datesPlannerCopyEnabled)
      .maybeSingle();
    if (!copyError)
      plannerCopyEnabled = copySetting?.value !== "false";
  } catch {}
  // Fetch every own date page by page (no display cap), so the
  // merged month list and the .ics cover all of them.
  const own = [];
  let total = null;
  let summary = null;
  while (total === null || own.length < total) {
    const countView = !plannerCounted && total === null;
    const { data, error } = await supabase.rpc(RPCS.myDatesPlanner, {
      p_limit: PLANNER.pageSize, p_offset: own.length,
      p_count_view: countView });
    if (error || !data) {
      plannerFailed = true; renderPlanner(); return false;
    }
    if (data.enabled === false) { plannerEl.hidden = true; return false; }
    if (countView) plannerCounted = true;
    total = Number(data.total) || 0;
    summary = data.summary ?? summary;
    const items = Array.isArray(data.items) ? data.items : [];
    own.push(...items);
    if (!items.length) break;
  }
  plannerOwn = own;
  plannerSummary = summary;
  plannerLoaded = true; plannerFailed = false;
  renderPlanner();
  return true;
}
async function loadPlanner() {
  if (!plannerEl) return;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session?.user?.id) return;
  } catch { return; }
  plannerEl.hidden = false;
  renderPlanner();
  await refreshPlanner();
}
plannerEl?.addEventListener("input", () => {
  plannerDraft = {
    title: plannerEl.querySelector("#plannerTitle")?.value ?? "",
    date: plannerEl.querySelector("#plannerDate")?.value ?? "",
    type: plannerEl.querySelector("#plannerType")?.value ?? "",
    note: plannerEl.querySelector("#plannerNote")?.value ?? "",
  };
});
plannerEl?.addEventListener("submit", async (event) => {
  if (event.target.id !== "plannerForm") return;
  event.preventDefault();
  const addButton = plannerEl.querySelector("#plannerAdd");
  if (!addButton || addButton.disabled) return;
  if (!plannerDraft.title.trim() || !plannerDraft.date) {
    plannerStatus = PLANNER.invalid; renderPlanner(); return;
  }
  addButton.disabled = true;
  const { data, error } = await supabase.rpc(
    RPCS.saveDatesPlannerDate, {
      p_id: plannerEditingId,
      p_title: plannerDraft.title.trim(),
      p_date: plannerDraft.date,
      p_type: plannerEl.querySelector("#plannerType").value,
      p_note: plannerDraft.note.trim() || null });
  if (error || data?.ok === false) {
    plannerStatus = PLANNER.failed; renderPlanner(); return;
  }
  plannerEditingId = null;
  plannerDraft = { title: "", date: "", type: "", note: "" };
  plannerStatus = PLANNER.added;
  await refreshPlanner();
});
plannerEl?.addEventListener("click", async (event) => {
  if (event.target.closest("#plannerCopy")) {
    const { text, count } = buildPlannerCopyText(
      plannerOwn, istTodayKey());
    if (!count) return;
    try {
      await navigator.clipboard.writeText(text);
      plannerCopyFeedback = PLANNER.copy.copiedLabel;
      void Promise.resolve(supabase.rpc(
        RPCS.recordDatesPlannerCopy, { p_dates: count }))
        .catch(() => {});
    } catch {
      plannerCopyFeedback = PLANNER.copy.failedLabel;
    }
    renderPlanner();
    setTimeout(() => { plannerCopyFeedback = "";
      renderPlanner(); }, PLANNER.copy.feedbackMs);
    return;
  }
  if (event.target.closest("#plannerIcs")) {
    if (!plannerOwn.length) return;
    try {
      const blob = new Blob([buildPlannerIcs(plannerOwn)],
        { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = PLANNER.ics.fileName;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), PLANNER.ics.feedbackMs);
      plannerIcsFeedback = PLANNER.ics.doneLabel;
      void Promise.resolve(supabase.rpc(RPCS.recordDatesPlannerIcs))
        .catch(() => {});
    } catch {
      plannerIcsFeedback = PLANNER.ics.failedLabel;
    }
    renderPlanner();
    setTimeout(() => { plannerIcsFeedback = ""; renderPlanner(); },
      PLANNER.ics.feedbackMs);
    return;
  }
  const editButton = event.target.closest("[data-planner-edit]");
  if (editButton) {
    const item = plannerOwn.find((row) =>
      String(row.id) === editButton.dataset.plannerEdit);
    if (!item) return;
    plannerEditingId = item.id;
    plannerDraft = { title: item.title, date: item.date,
      type: item.type, note: item.note ?? "" };
    plannerStatus = "";
    renderPlanner();
    plannerEl.querySelector("#plannerTitle")?.focus();
    return;
  }
  const deleteButton = event.target.closest("[data-planner-delete]");
  if (deleteButton) {
    if (deleteButton.disabled) return;
    deleteButton.disabled = true;
    const { data, error } = await supabase.rpc(
      RPCS.deleteDatesPlannerDate,
      { p_id: deleteButton.dataset.plannerDelete });
    if (error || data?.ok === false) {
      plannerStatus = PLANNER.failed; renderPlanner(); return;
    }
    if (String(plannerEditingId) === deleteButton.dataset.plannerDelete) {
      plannerEditingId = null;
      plannerDraft = { title: "", date: "", type: "", note: "" };
    }
    plannerStatus = PLANNER.removed;
    await refreshPlanner();
    return;
  }
  if (event.target.closest("#plannerCancel")) {
    plannerEditingId = null;
    plannerDraft = { title: "", date: "", type: "", note: "" };
    plannerStatus = "";
    renderPlanner();
  }
});


// Group plan (DATES.groupPlan): plan for an exam/event date
// together — create manually or linked to an official or
// your own personal date, join by code, members @username,
// prep checklist, notes, countdown. Member-only; signed-out
// sees nothing. Pure helpers (unit-tested by extraction).
const GROUP_PLAN = DATES.groupPlan ?? {};
const groupPlanEl = document.querySelector("#datesGroupPlan");
let myGroupPlans = [];
let groupPlanLoaded = false;
let groupPlanFailed = false;
let groupPlanCounted = false;
let groupPlanStatus = "";
let groupPlanCopyEnabled = true;
const COPY_PLAN = GROUP_PLAN.copy ?? {};
let groupPlanJoinCode = "";
let groupPlanDraft = { source: "", title: "", date: "" };
function buildGroupPlanSections(plans) {
  const key = (plan) => plan.planDate ?? "";
  const open = (plans ?? [])
    .filter((plan) => plan.status === "open")
    .sort((a, b) => key(a).localeCompare(key(b)));
  const past = (plans ?? [])
    .filter((plan) => plan.status !== "open")
    .sort((a, b) => key(b).localeCompare(key(a)));
  return { open, past };
}
function groupPlanFill(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
}
function groupPlanItemLine(item) {
  return groupPlanFill(GROUP_PLAN.itemLine, {
    mark: item.done ? GROUP_PLAN.itemDoneMark
      : GROUP_PLAN.itemOpenMark,
    title: item.title ?? "",
    assignee: item.assigneeUsername
      ? `@${item.assigneeUsername}` : GROUP_PLAN.unassigned });
}
// Copy group plan (DATES.groupPlan.copy): one plan as plain
// text, clipboard only. Pure builder (unit-tested by
// extraction); whenText is the already-formatted date +
// countdown line from the render path.
function buildGroupPlanCopyText(plan, whenText) {
  const lines = [groupPlanFill(COPY_PLAN.heading,
    { title: plan.title ?? "" })];
  if (whenText) lines.push(whenText);
  if (plan.status === "closed") lines.push(COPY_PLAN.closedLine);
  if (plan.status === "past") lines.push(COPY_PLAN.pastLine);
  lines.push("", COPY_PLAN.membersTitle);
  (plan.members ?? []).forEach((member) => lines.push(
    groupPlanFill(COPY_PLAN.memberLine,
      { username: member.username ?? "" })));
  if ((plan.items ?? []).length) {
    lines.push("", COPY_PLAN.itemsTitle);
    plan.items.forEach((item) => lines.push(groupPlanFill(
      COPY_PLAN.itemLine, {
        mark: item.done ? GROUP_PLAN.itemDoneMark
          : GROUP_PLAN.itemOpenMark,
        title: item.title ?? "",
        assignee: item.assigneeUsername
          ? `@${item.assigneeUsername}` : GROUP_PLAN.unassigned })));
  }
  if ((plan.notes ?? []).length) {
    lines.push("", COPY_PLAN.notesTitle);
    plan.notes.forEach((note) => lines.push(groupPlanFill(
      COPY_PLAN.noteLine, { username: note.username ?? "",
        body: note.body })));
  }
  return lines.join("\n");
}
function groupPlanProgressLine(plan) {
  const items = plan.items ?? [];
  if (!items.length) return "";
  return groupPlanFill(GROUP_PLAN.itemProgress, {
    done: items.filter((item) => item.done).length,
    total: items.length });
}
async function groupPlanAction(run, done) {
  const { data, error } = await run();
  if (error || data?.ok === false) {
    groupPlanStatus = done(null); renderGroupPlan(); return;
  }
  groupPlanStatus = done(data);
  groupPlanLoaded = false;
  await refreshGroupPlans();
}
function renderGroupPlan() {
  if (!groupPlanEl || groupPlanEl.hidden) return;
  const head = `<h2 class="dates-planner-title">${GROUP_PLAN.title}</h2>
    <p class="dates-countdown-hint">${GROUP_PLAN.intro}</p>
    <p class="dates-countdown-status" role="status">${escapePlannerHtml(groupPlanStatus)}</p>`;
  if (!groupPlanLoaded && !groupPlanFailed) {
    groupPlanEl.innerHTML = `${head}<p class="dates-countdown-hint">${GROUP_PLAN.loading}</p>`;
    return;
  }
  if (groupPlanFailed && !groupPlanLoaded) {
    groupPlanEl.innerHTML = `${head}<p class="dates-countdown-hint">${GROUP_PLAN.failed}</p>`;
    return;
  }
  const noteDrafts = {};
  groupPlanEl.querySelectorAll("[data-plan-note-input]")
    .forEach((input) => {
      if (input.value) noteDrafts[input.dataset.planNoteInput]
        = input.value;
    });
  const itemDrafts = {};
  groupPlanEl.querySelectorAll("[data-plan-item-input]")
    .forEach((input) => {
      if (input.value) itemDrafts[input.dataset.planItemInput]
        = input.value;
    });
  const todayKey = istTodayKey();
  const { open, past } = buildGroupPlanSections(myGroupPlans);
  const renderOne = (plan) => {
    const isOpen = plan.status === "open";
    const members = (plan.members ?? []).map((member) => {
      const tags = [member.isMe ? GROUP_PLAN.you : "",
        member.isCreator ? GROUP_PLAN.creator : ""]
        .filter(Boolean).join(", ");
      return `<li><span>${escapePlannerHtml(groupPlanFill(
        GROUP_PLAN.memberLine, { username:
          `${member.username ?? ""}${tags ? ` (${tags})` : ""}` }))}</span></li>`;
    }).join("");
    const progress = groupPlanProgressLine(plan);
    const items = (plan.items ?? []).length
      ? `<ul class="dates-planner-list">${plan.items.map((item) => `
          <li><span>${escapePlannerHtml(groupPlanItemLine(item))}</span>
          ${isOpen ? `<button type="button" class="dates-type-filter-choice" data-plan-item-done="${escapePlannerHtml(item.id)}" data-done="${item.done ? "1" : ""}">${item.done ? GROUP_PLAN.itemUndoLabel : GROUP_PLAN.itemDoneLabel}</button>` : ""}
          ${item.isMine || plan.isCreator ? `<button type="button" class="dates-type-filter-choice" data-plan-item-delete="${escapePlannerHtml(item.id)}">${GROUP_PLAN.deleteItem}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="dates-countdown-hint">${GROUP_PLAN.itemsEmpty}</p>`;
    const assigneeOptions = `<option value="">${GROUP_PLAN.unassigned}</option>`
      + (plan.members ?? []).filter((member) => member.username)
        .map((member) => `<option value="${escapePlannerHtml(member.username)}">@${escapePlannerHtml(member.username)}</option>`).join("");
    const itemForm = isOpen ? `
      <div class="dates-planner-form">
        <label class="sr-only" for="planItem-${escapePlannerHtml(plan.id)}">${GROUP_PLAN.itemsTitle}</label>
        <input id="planItem-${escapePlannerHtml(plan.id)}" type="text" maxlength="${GROUP_PLAN.itemMax}" placeholder="${escapePlannerHtml(GROUP_PLAN.itemPlaceholder)}" autocomplete="off" value="${escapePlannerHtml(itemDrafts[plan.id] ?? "")}" data-plan-item-input="${escapePlannerHtml(plan.id)}">
        <label class="sr-only" for="planAssignee-${escapePlannerHtml(plan.id)}">${GROUP_PLAN.assigneeLabel}</label>
        <select id="planAssignee-${escapePlannerHtml(plan.id)}" data-plan-assignee="${escapePlannerHtml(plan.id)}">${assigneeOptions}</select>
        <button type="button" class="calendar-link" data-plan-item-add="${escapePlannerHtml(plan.id)}">${GROUP_PLAN.addItem}</button>
      </div>` : "";
    const notes = (plan.notes ?? []).length
      ? `<ul class="dates-planner-list">${plan.notes.map((note) => `
          <li><span>${escapePlannerHtml(groupPlanFill(GROUP_PLAN.noteLine,
            { username: note.username ?? "", body: note.body }))}</span>
          ${note.isMe ? `<button type="button" class="dates-type-filter-choice" data-plan-note-delete="${escapePlannerHtml(note.id)}">${GROUP_PLAN.deleteNote}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="dates-countdown-hint">${GROUP_PLAN.notesEmpty}</p>`;
    const noteForm = isOpen ? `
      <div class="dates-planner-form">
        <label class="sr-only" for="planNote-${escapePlannerHtml(plan.id)}">${GROUP_PLAN.notesTitle}</label>
        <input id="planNote-${escapePlannerHtml(plan.id)}" type="text" maxlength="${GROUP_PLAN.noteMax}" placeholder="${escapePlannerHtml(GROUP_PLAN.notePlaceholder)}" autocomplete="off" value="${escapePlannerHtml(noteDrafts[plan.id] ?? "")}" data-plan-note-input="${escapePlannerHtml(plan.id)}">
        <button type="button" class="calendar-link" data-plan-note-add="${escapePlannerHtml(plan.id)}">${GROUP_PLAN.addNote}</button>
      </div>` : "";
    const statusLabel = plan.status === "closed" ? GROUP_PLAN.closed
      : plan.status === "past" ? GROUP_PLAN.past : "";
    const when = groupPlanFill(GROUP_PLAN.whenLine, {
      date: `${weekdayLabel.format(dateByISO(plan.planDate))}, ${dateLabel.format(dateByISO(plan.planDate))}`,
      countdown: plannerDaysText(plan.planDate, todayKey) });
    return `
      <div>
        <h3 class="dates-planner-month">${escapePlannerHtml(groupPlanFill(GROUP_PLAN.planLine, { title: plan.title ?? "" }))}${statusLabel ? ` · ${statusLabel}` : ""}</h3>
        <p class="dates-countdown-hint">${escapePlannerHtml(when)}</p>
        <p class="dates-countdown-hint">${escapePlannerHtml(groupPlanFill(GROUP_PLAN.codeLine, { code: plan.code ?? "" }))}</p>
        <p class="dates-countdown-hint">${GROUP_PLAN.membersTitle}</p>
        <ul class="dates-planner-list">${members}</ul>
        <p class="dates-countdown-hint">${GROUP_PLAN.itemsTitle}${progress ? ` · ${escapePlannerHtml(progress)}` : ""}</p>
        ${items}${itemForm}
        <p class="dates-countdown-hint">${GROUP_PLAN.notesTitle}</p>
        ${notes}${noteForm}
        ${groupPlanCopyEnabled ? `<div class="dates-planner-form"><button type="button" class="calendar-link" data-plan-copy="${escapePlannerHtml(plan.id)}">${COPY_PLAN.label}</button></div>` : ""}
        ${isOpen ? `<div class="dates-planner-form"><button type="button" class="calendar-link" data-plan-leave="${escapePlannerHtml(plan.id)}" data-creator="${plan.isCreator ? "1" : ""}">${plan.isCreator ? GROUP_PLAN.close : GROUP_PLAN.leave}</button></div>` : ""}
      </div>`;
  };
  const officialOptions = dates
    .filter((row) => (row.ends_on || row.starts_on) >= todayKey)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
    .map((row) => `<option value="official:${escapePlannerHtml(row.id)}"${groupPlanDraft.source === `official:${row.id}` ? " selected" : ""}>${escapePlannerHtml(groupPlanFill(GROUP_PLAN.sourceLine, { kind: GROUP_PLAN.sourceOfficial, title: row.title, date: row.starts_on }))}</option>`)
    .join("");
  const personalOptions = plannerOwn
    .filter((item) => item.date >= todayKey)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => `<option value="personal:${escapePlannerHtml(item.id)}"${groupPlanDraft.source === `personal:${item.id}` ? " selected" : ""}>${escapePlannerHtml(groupPlanFill(GROUP_PLAN.sourceLine, { kind: GROUP_PLAN.sourcePersonal, title: item.title, date: item.date }))}</option>`)
    .join("");
  const linked = Boolean(groupPlanDraft.source);
  groupPlanEl.innerHTML = `${head}
    <div class="dates-planner-form">
      <label>${GROUP_PLAN.sourceLabel}<select id="groupPlanSource">
        <option value="">${GROUP_PLAN.sourceManual}</option>
        ${officialOptions}${personalOptions}</select></label>
      <label>${GROUP_PLAN.titleLabel}<input id="groupPlanTitle" type="text" maxlength="${GROUP_PLAN.titleMax}" placeholder="${escapePlannerHtml(GROUP_PLAN.titlePlaceholder)}" autocomplete="off" value="${escapePlannerHtml(groupPlanDraft.title)}"${linked ? " disabled" : ""}></label>
      <label>${GROUP_PLAN.dateLabel}<input id="groupPlanDate" type="date" value="${escapePlannerHtml(groupPlanDraft.date || todayKey)}"${linked ? " disabled" : ""}></label>
      <button id="groupPlanCreate" type="button" class="calendar-link">${GROUP_PLAN.create}</button>
    </div>
    <div class="dates-planner-form">
      <label class="sr-only" for="groupPlanJoinCode">${GROUP_PLAN.joinPlaceholder}</label>
      <input id="groupPlanJoinCode" type="text" maxlength="${GROUP_PLAN.codeLength}" placeholder="${escapePlannerHtml(GROUP_PLAN.joinPlaceholder)}" autocomplete="off" value="${escapePlannerHtml(groupPlanJoinCode)}">
      <button id="groupPlanJoin" type="button" class="calendar-link">${GROUP_PLAN.join}</button>
    </div>
    ${!open.length && !past.length ? `<p class="dates-countdown-hint">${GROUP_PLAN.empty}</p>` : ""}
    ${open.length ? `<p class="dates-countdown-hint">${GROUP_PLAN.openTitle}</p>${open.map(renderOne).join("")}` : ""}
    ${past.length ? `<p class="dates-countdown-hint">${GROUP_PLAN.pastTitle}</p>${past.map(renderOne).join("")}` : ""}`;
}
async function refreshGroupPlans() {
  if (!groupPlanEl || groupPlanEl.hidden) return false;
  renderGroupPlan();
  const countView = !groupPlanCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myDatesGroupPlans, { p_count_view: countView });
  if (error || !data) {
    groupPlanFailed = true; renderGroupPlan(); return false;
  }
  if (data.enabled === false) {
    groupPlanEl.hidden = true; return false;
  }
  if (countView) groupPlanCounted = true;
  groupPlanCopyEnabled = data.copyEnabled !== false;
  myGroupPlans = Array.isArray(data.plans) ? data.plans : [];
  groupPlanLoaded = true; groupPlanFailed = false;
  renderGroupPlan();
  return true;
}
async function loadGroupPlan() {
  if (!groupPlanEl) return;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session?.user?.id) return;
    const { data: setting } = await supabase
      .from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.datesGroupPlanEnabled)
      .maybeSingle();
    if (setting?.value === "false") return;
  } catch { return; }
  groupPlanEl.hidden = false;
  renderGroupPlan();
  await refreshGroupPlans();
}
groupPlanEl?.addEventListener("input", (event) => {
  if (event.target.closest("#groupPlanJoinCode")) {
    groupPlanJoinCode = event.target.value; return;
  }
  groupPlanDraft = {
    source: groupPlanEl.querySelector("#groupPlanSource")?.value
      ?? groupPlanDraft.source,
    title: groupPlanEl.querySelector("#groupPlanTitle")?.value
      ?? groupPlanDraft.title,
    date: groupPlanEl.querySelector("#groupPlanDate")?.value
      ?? groupPlanDraft.date,
  };
  if (event.target.closest("#groupPlanSource")) renderGroupPlan();
});
groupPlanEl?.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  const pick = (selector, id) => groupPlanEl.querySelector(
    `[${selector}="${CSS.escape(id)}"]`);
  if (button.id === "groupPlanCreate") {
    const [kind, ref] = groupPlanDraft.source
      ? groupPlanDraft.source.split(/:(.+)/).filter(Boolean)
      : ["manual", null];
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.createDatesGroupPlan, {
        p_title: kind === "manual"
          ? groupPlanDraft.title.trim() : null,
        p_date: kind === "manual"
          ? (groupPlanDraft.date || null) : null,
        p_source_kind: kind, p_source_ref: ref }),
      (data) => (data?.ok ? GROUP_PLAN.created
        : GROUP_PLAN.createFailed));
    if (groupPlanStatus === GROUP_PLAN.created) {
      groupPlanDraft = { source: "", title: "", date: "" };
      renderGroupPlan();
    }
    return;
  }
  if (button.id === "groupPlanJoin") {
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.joinDatesGroupPlan, { p_code: groupPlanJoinCode }),
      (data) => (!data?.ok ? GROUP_PLAN.joinFailed
        : data.already ? GROUP_PLAN.joinAlready
        : GROUP_PLAN.joined));
    return;
  }
  if (button.dataset.planItemAdd) {
    const id = button.dataset.planItemAdd;
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.addDatesGroupPlanItem, {
        p_plan: id,
        p_title: pick("data-plan-item-input", id)?.value ?? "",
        p_assignee: pick("data-plan-assignee", id)?.value
          || null }),
      (data) => (data?.ok ? "" : GROUP_PLAN.itemFailed));
    return;
  }
  if (button.dataset.planItemDone) {
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.setDatesGroupPlanItemDone, {
        p_item: button.dataset.planItemDone,
        p_done: !button.dataset.done }),
      (data) => (data?.ok ? "" : GROUP_PLAN.itemFailed));
    return;
  }
  if (button.dataset.planItemDelete) {
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.deleteDatesGroupPlanItem,
      { p_item: button.dataset.planItemDelete }),
      (data) => (data?.ok ? "" : GROUP_PLAN.itemFailed));
    return;
  }
  if (button.dataset.planNoteAdd) {
    const id = button.dataset.planNoteAdd;
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.addDatesGroupPlanNote, {
        p_plan: id,
        p_body: pick("data-plan-note-input", id)?.value ?? "" }),
      (data) => (data?.ok ? "" : GROUP_PLAN.noteFailed));
    return;
  }
  if (button.dataset.planNoteDelete) {
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.deleteDatesGroupPlanNote,
      { p_note: button.dataset.planNoteDelete }),
      (data) => (data?.ok ? "" : GROUP_PLAN.noteFailed));
    return;
  }
  if (button.dataset.planCopy) {
    const plan = myGroupPlans.find((entry) =>
      String(entry.id) === button.dataset.planCopy);
    if (!plan || !groupPlanCopyEnabled) return;
    button.disabled = true;
    try {
      const when = groupPlanFill(COPY_PLAN.whenLine, {
        date: `${weekdayLabel.format(dateByISO(plan.planDate))}, ${dateLabel.format(dateByISO(plan.planDate))}`,
        countdown: plannerDaysText(plan.planDate,
          istTodayKey()) });
      await navigator.clipboard.writeText(
        buildGroupPlanCopyText(plan, when));
      button.textContent = COPY_PLAN.copiedLabel;
      void Promise.resolve(supabase.rpc(
        RPCS.recordDatesGroupPlanCopy,
        { p_plan: plan.id })).catch(() => {});
    } catch {
      button.textContent = COPY_PLAN.failedLabel;
    }
    setTimeout(() => {
      button.disabled = false;
      button.textContent = COPY_PLAN.label ?? "";
    }, COPY_PLAN.feedbackMs);
    return;
  }
  if (button.dataset.planLeave) {
    if (!window.confirm(button.dataset.creator
        ? GROUP_PLAN.closeConfirm : GROUP_PLAN.leaveConfirm)) return;
    button.disabled = true;
    await groupPlanAction(() => supabase.rpc(
      RPCS.leaveDatesGroupPlan,
      { p_plan: button.dataset.planLeave }),
      (data) => (!data?.ok ? GROUP_PLAN.leaveFailed
        : data.closed ? GROUP_PLAN.closedDone : GROUP_PLAN.left));
  }
});


// Event prep (DATES.eventPrep): invite-only sibling of
// the group plan above — invited by @username (no
// code), tasks with assignee/due date/status, member
// comments, owner edit/close/remove, Mine/Joined/
// Completed + search. Member-only; signed-out sees
// nothing. Pure helpers (unit-tested by extraction).
const EVENT_PREP = DATES.eventPrep ?? {};
const PREP_STATUS_FILTER = EVENT_PREP.statusFilter ?? {};
const eventPrepEl = document.querySelector("#datesEventPrep");
let myEventPreps = [];
let eventPrepLoaded = false;
let eventPrepFailed = false;
let eventPrepCounted = false;
let eventPrepStatus = "";
let eventPrepList = EVENT_PREP.lists?.[0]?.id ?? "mine";
let eventPrepQuery = "";
let eventPrepStatusFilterEnabled = true;
let eventPrepStatusFilter =
  PREP_STATUS_FILTER.options?.[0]?.[0] ?? "all";
let eventPrepDraft = { source: "", title: "", date: "" };
let eventPrepEditingId = null;
let eventPrepSignature = "";
function eventPrepProgress(prep) {
  const tasks = prep.tasks ?? [];
  return { done: tasks.filter((t) => t.status === "done").length,
    total: tasks.length };
}
function eventPrepProgressLine(prep) {
  const { done, total } = eventPrepProgress(prep);
  if (!total) return EVENT_PREP.progressNone;
  return groupPlanFill(EVENT_PREP.progressLine,
    { done, total });
}
function eventPrepListOf(prep) {
  if (prep.status === "completed") return "completed";
  return prep.isOwner ? "mine" : "joined";
}
// Pure prep status (unit-tested by extraction):
// Completed = every task done, Closed = closed
// before that, Open = still open with tasks left.
function eventPrepStatusOf(prep) {
  const { done, total } = eventPrepProgress(prep);
  if (total > 0 && done === total) return "completed";
  if (prep.status !== "open") return "closed";
  return "open";
}
function filterEventPreps(preps, list, query,
    statusFilter = "all") {
  const q = String(query ?? "").trim().toLowerCase()
    .replace(/^@/, "");
  return (preps ?? []).filter((prep) =>
    eventPrepListOf(prep) === list
    && (!statusFilter || statusFilter === "all"
      || eventPrepStatusOf(prep) === statusFilter)
    && (!q
      || (prep.title ?? "").toLowerCase().includes(q)
      || (prep.tasks ?? []).some((task) =>
        (task.title ?? "").toLowerCase().includes(q)
        || (task.assigneeUsername ?? "")
          .toLowerCase().includes(q))
      || (prep.members ?? []).some((member) =>
        (member.username ?? "").toLowerCase().includes(q))
      || (prep.ownerUsername ?? "")
        .toLowerCase().includes(q)))
    .sort((a, b) => (a.eventDate ?? "")
      .localeCompare(b.eventDate ?? "")
      || (a.title ?? "").localeCompare(b.title ?? ""));
}
const eventPrepStatusLabel = (id) =>
  (EVENT_PREP.statuses ?? [])
    .find((status) => status.id === id)?.label ?? id;
async function eventPrepAction(run, done) {
  const { data, error } = await run();
  if (error || data?.ok === false) {
    eventPrepStatus = done(null); renderEventPrep(); return null;
  }
  eventPrepStatus = done(data);
  eventPrepSignature = "";
  await refreshEventPreps();
  return data;
}
function renderEventPrep() {
  if (!eventPrepEl || eventPrepEl.hidden) return;
  const keep = {};
  eventPrepEl.querySelectorAll("[data-ep-keep]")
    .forEach((field) => { keep[field.id] = field.value; });
  const searchFocused = document.activeElement?.id
    === "eventPrepSearch";
  const head = `<h2 class="dates-planner-title">${EVENT_PREP.title}</h2>
    <p class="dates-countdown-hint">${EVENT_PREP.intro}</p>
    <p class="dates-countdown-status" role="status">${escapePlannerHtml(eventPrepStatus)}</p>`;
  if (!eventPrepLoaded && !eventPrepFailed) {
    eventPrepEl.innerHTML = `${head}<p class="dates-countdown-hint">${EVENT_PREP.loading}</p>`;
    return;
  }
  if (eventPrepFailed && !eventPrepLoaded) {
    eventPrepEl.innerHTML = `${head}<p class="dates-countdown-hint">${EVENT_PREP.failed}</p>`;
    return;
  }
  const todayKey = istTodayKey();
  const esc = escapePlannerHtml;
  const renderOne = (prep) => {
    const open = prep.status === "open";
    const accepted = prep.myStatus === "accepted";
    const when = groupPlanFill(EVENT_PREP.whenLine, {
      date: `${weekdayLabel.format(dateByISO(prep.eventDate))}, ${dateLabel.format(dateByISO(prep.eventDate))}`,
      countdown: plannerDaysText(prep.eventDate, todayKey) });
    const members = (prep.members ?? []).map((member) => {
      const tags = [member.isMe ? EVENT_PREP.you : "",
        member.isOwner ? EVENT_PREP.owner : "",
        member.status === "invited"
          ? EVENT_PREP.invited : ""]
        .filter(Boolean).join(", ");
      const remove = prep.isOwner && open && !member.isOwner
        ? ` <button type="button" class="dates-type-filter-choice" data-ep-remove="${esc(prep.id)}" data-ep-user="${esc(member.username ?? "")}">${EVENT_PREP.removeMember}</button>` : "";
      return `<li><span>${esc(groupPlanFill(
        EVENT_PREP.memberLine, { username:
          `${member.username ?? ""}${tags ? ` (${tags})` : ""}` }))}</span>${remove}</li>`;
    }).join("");
    const inviteForm = accepted && open ? `
      <div class="dates-planner-form">
        <label class="sr-only" for="epInvite-${esc(prep.id)}">${EVENT_PREP.inviteLabel}</label>
        <input id="epInvite-${esc(prep.id)}" type="text" placeholder="${esc(EVENT_PREP.invitePlaceholder)}" autocomplete="off" data-ep-keep data-ep-invite-input="${esc(prep.id)}">
        <button type="button" class="calendar-link" data-ep-invite="${esc(prep.id)}">${EVENT_PREP.invite}</button>
      </div>` : "";
    const tasks = (prep.tasks ?? []).length
      ? `<ul class="dates-planner-list">${prep.tasks.map((task) => {
          const canEdit = open && (prep.isOwner
            || task.isMine || task.isAssignee);
          const line = groupPlanFill(EVENT_PREP.taskLine, {
            title: task.title ?? "",
            assignee: task.assigneeUsername
              ? `@${task.assigneeUsername}`
              : EVENT_PREP.unassigned,
            status: eventPrepStatusLabel(task.status) })
            + (task.dueDate ? ` · ${groupPlanFill(
              EVENT_PREP.taskDueLine, { date:
                `${weekdayLabel.format(dateByISO(task.dueDate))}, ${dateLabel.format(dateByISO(task.dueDate))}` })}` : "");
          const statusSelect = canEdit ? `
            <label class="sr-only" for="epStatus-${esc(task.id)}">${esc(task.title ?? "")}</label>
            <select id="epStatus-${esc(task.id)}" data-ep-task-status="${esc(task.id)}">${(EVENT_PREP.statuses ?? []).map((status) =>
              `<option value="${esc(status.id)}"${status.id === task.status ? " selected" : ""}>${esc(status.label)}</option>`).join("")}</select>` : "";
          const del = open && (prep.isOwner || task.isMine)
            ? ` <button type="button" class="dates-type-filter-choice" data-ep-task-delete="${esc(task.id)}">${EVENT_PREP.deleteTask}</button>` : "";
          return `<li><span>${esc(line)}</span>${statusSelect}${del}</li>`;
        }).join("")}</ul>`
      : `<p class="dates-countdown-hint">${EVENT_PREP.tasksEmpty}</p>`;
    const assigneeOptions = `<option value="">${EVENT_PREP.unassigned}</option>`
      + (prep.members ?? [])
        .filter((member) => member.username
          && member.status === "accepted")
        .map((member) => `<option value="${esc(member.username)}">@${esc(member.username)}</option>`).join("");
    const taskForm = accepted && open ? `
      <div class="dates-planner-form">
        <label class="sr-only" for="epTask-${esc(prep.id)}">${EVENT_PREP.tasksTitle}</label>
        <input id="epTask-${esc(prep.id)}" type="text" maxlength="${EVENT_PREP.taskMax}" placeholder="${esc(EVENT_PREP.taskPlaceholder)}" autocomplete="off" data-ep-keep data-ep-task-input="${esc(prep.id)}">
        <label class="sr-only" for="epAssignee-${esc(prep.id)}">${EVENT_PREP.assigneeLabel}</label>
        <select id="epAssignee-${esc(prep.id)}" data-ep-keep data-ep-assignee="${esc(prep.id)}">${assigneeOptions}</select>
        <label>${EVENT_PREP.dueLabel}<input id="epDue-${esc(prep.id)}" type="date" data-ep-keep data-ep-due="${esc(prep.id)}"></label>
        <button type="button" class="calendar-link" data-ep-task-add="${esc(prep.id)}">${EVENT_PREP.addTask}</button>
      </div>` : "";
    const comments = (prep.comments ?? []).length
      ? `<ul class="dates-planner-list">${prep.comments.map((comment) => `
          <li><span>${esc(groupPlanFill(EVENT_PREP.commentLine,
            { username: comment.username ?? "",
              body: comment.body }))}</span>
          ${comment.isMe || prep.isOwner ? `<button type="button" class="dates-type-filter-choice" data-ep-comment-delete="${esc(comment.id)}">${EVENT_PREP.deleteComment}</button>` : ""}</li>`).join("")}</ul>`
      : `<p class="dates-countdown-hint">${EVENT_PREP.commentsEmpty}</p>`;
    const commentForm = accepted && open ? `
      <div class="dates-planner-form">
        <label class="sr-only" for="epComment-${esc(prep.id)}">${EVENT_PREP.commentsTitle}</label>
        <input id="epComment-${esc(prep.id)}" type="text" maxlength="${EVENT_PREP.commentMax}" placeholder="${esc(EVENT_PREP.commentPlaceholder)}" autocomplete="off" data-ep-keep data-ep-comment-input="${esc(prep.id)}">
        <button type="button" class="calendar-link" data-ep-comment-add="${esc(prep.id)}">${EVENT_PREP.addComment}</button>
      </div>` : "";
    const editForm = prep.isOwner && open
        && eventPrepEditingId === prep.id ? `
      <div class="dates-planner-form">
        <label>${EVENT_PREP.titleLabel}<input id="epEditTitle-${esc(prep.id)}" type="text" maxlength="${EVENT_PREP.titleMax}" autocomplete="off" value="${esc(prep.title ?? "")}" data-ep-keep></label>
        <label>${EVENT_PREP.dateLabel}<input id="epEditDate-${esc(prep.id)}" type="date" value="${esc(prep.eventDate ?? "")}" data-ep-keep></label>
        <button type="button" class="calendar-link" data-ep-edit-save="${esc(prep.id)}">${EVENT_PREP.saveEdit}</button>
        <button type="button" class="calendar-link" data-ep-edit-cancel="1">${EVENT_PREP.cancelEdit}</button>
      </div>` : "";
    const ownerActions = prep.isOwner ? `
      <div class="dates-planner-form">
        ${open && eventPrepEditingId !== prep.id ? `<button type="button" class="calendar-link" data-ep-edit="${esc(prep.id)}">${EVENT_PREP.edit}</button>` : ""}
        <button type="button" class="calendar-link" data-ep-close="${esc(prep.id)}" data-ep-open="${open ? "1" : ""}">${open ? EVENT_PREP.close : EVENT_PREP.reopen}</button>
      </div>` : "";
    const memberActions = !prep.isOwner && accepted && open
      ? `<div class="dates-planner-form"><button type="button" class="calendar-link" data-ep-leave="${esc(prep.id)}">${EVENT_PREP.leave}</button></div>` : "";
    const inviteActions = prep.myStatus === "invited" && open
      ? `<p class="dates-countdown-hint">${EVENT_PREP.invitedLine}</p>
         <div class="dates-planner-form">
           <button type="button" class="calendar-link" data-ep-respond="${esc(prep.id)}" data-ep-accept="1">${EVENT_PREP.accept}</button>
           <button type="button" class="calendar-link" data-ep-respond="${esc(prep.id)}" data-ep-accept="">${EVENT_PREP.decline}</button>
         </div>` : "";
    const body = accepted ? `
        <p class="dates-countdown-hint">${esc(eventPrepProgressLine(prep))}</p>
        <p class="dates-countdown-hint">${EVENT_PREP.membersTitle}</p>
        <ul class="dates-planner-list">${members}</ul>
        ${inviteForm}
        <p class="dates-countdown-hint">${EVENT_PREP.tasksTitle}</p>
        ${tasks}${taskForm}
        <p class="dates-countdown-hint">${EVENT_PREP.commentsTitle}</p>
        ${comments}${commentForm}` : "";
    return `
      <div>
        <h3 class="dates-planner-month">${esc(prep.title ?? "")}${open ? "" : ` · ${EVENT_PREP.completed}`}</h3>
        <p class="dates-countdown-hint">${esc(when)}</p>
        <p class="dates-countdown-hint">${esc(groupPlanFill(EVENT_PREP.ownerLine, { username: prep.ownerUsername ?? "" }))}</p>
        ${inviteActions}${body}${editForm}${ownerActions}${memberActions}
      </div>`;
  };
  const officialOptions = dates
    .filter((row) => (row.ends_on || row.starts_on) >= todayKey)
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
    .map((row) => `<option value="official:${esc(row.id)}"${eventPrepDraft.source === `official:${row.id}` ? " selected" : ""}>${esc(groupPlanFill(EVENT_PREP.sourceLine, { kind: EVENT_PREP.sourceOfficial, title: row.title, date: row.starts_on }))}</option>`)
    .join("");
  const personalOptions = plannerOwn
    .filter((item) => item.date >= todayKey)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((item) => `<option value="personal:${esc(item.id)}"${eventPrepDraft.source === `personal:${item.id}` ? " selected" : ""}>${esc(groupPlanFill(EVENT_PREP.sourceLine, { kind: EVENT_PREP.sourcePersonal, title: item.title, date: item.date }))}</option>`)
    .join("");
  const linked = Boolean(eventPrepDraft.source);
  const shown = filterEventPreps(myEventPreps,
    eventPrepList, eventPrepQuery,
    eventPrepStatusFilterEnabled
      ? eventPrepStatusFilter : "all");
  const listMeta = (EVENT_PREP.lists ?? [])
    .find((list) => list.id === eventPrepList);
  eventPrepEl.innerHTML = `${head}
    <div class="dates-planner-form">
      <label>${EVENT_PREP.sourceLabel}<select id="eventPrepSource">
        <option value="">${EVENT_PREP.sourceManual}</option>
        ${officialOptions}${personalOptions}</select></label>
      <label>${EVENT_PREP.titleLabel}<input id="eventPrepTitle" type="text" maxlength="${EVENT_PREP.titleMax}" placeholder="${esc(EVENT_PREP.titlePlaceholder)}" autocomplete="off" value="${esc(eventPrepDraft.title)}"${linked ? " disabled" : ""}></label>
      <label>${EVENT_PREP.dateLabel}<input id="eventPrepDate" type="date" value="${esc(eventPrepDraft.date || todayKey)}"${linked ? " disabled" : ""}></label>
      <button id="eventPrepCreate" type="button" class="calendar-link">${EVENT_PREP.create}</button>
    </div>
    <div class="dates-planner-form">
      <label class="sr-only" for="eventPrepSearch">${EVENT_PREP.searchLabel}</label>
      <input id="eventPrepSearch" type="search" placeholder="${esc(EVENT_PREP.searchPlaceholder)}" autocomplete="off" value="${esc(eventPrepQuery)}">
    </div>
    <p class="dates-type-filter">${(EVENT_PREP.lists ?? []).map((list) =>
      `<button type="button" class="dates-type-filter-choice" data-ep-list="${esc(list.id)}" aria-pressed="${eventPrepList === list.id}">${esc(list.label)}</button>`).join(" ")}</p>
    ${eventPrepStatusFilterEnabled ? `<p class="dates-type-filter" aria-label="${esc(PREP_STATUS_FILTER.label ?? "")}">${(PREP_STATUS_FILTER.options ?? []).map(([value, label]) =>
      `<button type="button" class="dates-type-filter-choice" data-ep-status-filter="${esc(value)}" aria-pressed="${eventPrepStatusFilter === value}">${esc(label)}</button>`).join(" ")}</p>` : ""}
    ${shown.length ? shown.map(renderOne).join("")
      : `<p class="dates-countdown-hint">${eventPrepQuery.trim() ? EVENT_PREP.searchEmpty : eventPrepStatusFilterEnabled && eventPrepStatusFilter !== "all" ? (PREP_STATUS_FILTER.empty ?? "") : (listMeta?.empty ?? "")}</p>`}`;
  Object.entries(keep).forEach(([id, value]) => {
    const field = eventPrepEl.querySelector(
      `#${CSS.escape(id)}`);
    if (field && value) field.value = value;
  });
  if (searchFocused) {
    const search = eventPrepEl.querySelector("#eventPrepSearch");
    search?.focus();
    search?.setSelectionRange(search.value.length,
      search.value.length);
  }
}
async function refreshEventPreps() {
  if (!eventPrepEl || eventPrepEl.hidden) return false;
  const countView = !eventPrepCounted;
  const { data, error } = await supabase.rpc(
    RPCS.myDatesEventPreps, { p_count_view: countView });
  if (error || !data) {
    eventPrepFailed = true; renderEventPrep(); return false;
  }
  if (data.enabled === false) {
    eventPrepEl.hidden = true; return false;
  }
  if (countView) eventPrepCounted = true;
  const preps = Array.isArray(data.preps) ? data.preps : [];
  const signature = JSON.stringify(preps);
  myEventPreps = preps;
  eventPrepLoaded = true; eventPrepFailed = false;
  if (signature !== eventPrepSignature) {
    eventPrepSignature = signature;
    renderEventPrep();
  }
  return true;
}
async function loadEventPrep() {
  if (!eventPrepEl) return;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session?.user?.id) return;
    const { data: settings } = await supabase
      .from(TABLES.siteSettings).select("key, value")
      .in("key", [SITE_SETTING_KEYS.datesEventPrepEnabled,
        SITE_SETTING_KEYS
          .datesEventPrepStatusFilterEnabled]);
    const settingValues = new Map((settings ?? [])
      .map((row) => [row.key, row.value]));
    if (settingValues.get(
      SITE_SETTING_KEYS.datesEventPrepEnabled)
        === "false") return;
    eventPrepStatusFilterEnabled = settingValues.get(
      SITE_SETTING_KEYS
        .datesEventPrepStatusFilterEnabled) !== "false";
    if (!eventPrepStatusFilterEnabled)
      eventPrepStatusFilter = "all";
  } catch { return; }
  eventPrepEl.hidden = false;
  renderEventPrep();
  await refreshEventPreps();
  void watchTables([TABLES.datesEventPreps,
    TABLES.datesEventPrepMembers, TABLES.datesEventPrepTasks,
    TABLES.datesEventPrepComments],
    () => refreshEventPreps());
  setInterval(() => {
    if (document.visibilityState === "visible")
      void refreshEventPreps();
  }, EVENT_PREP.refreshMs);
}
eventPrepEl?.addEventListener("input", (event) => {
  if (event.target.closest("#eventPrepSearch")) {
    eventPrepQuery = event.target.value;
    renderEventPrep();
    return;
  }
  eventPrepDraft = {
    source: eventPrepEl.querySelector("#eventPrepSource")?.value
      ?? eventPrepDraft.source,
    title: eventPrepEl.querySelector("#eventPrepTitle")?.value
      ?? eventPrepDraft.title,
    date: eventPrepEl.querySelector("#eventPrepDate")?.value
      ?? eventPrepDraft.date,
  };
  if (event.target.closest("#eventPrepSource"))
    renderEventPrep();
});
eventPrepEl?.addEventListener("change", async (event) => {
  const select = event.target.closest("[data-ep-task-status]");
  if (!select) return;
  const taskId = select.dataset.epTaskStatus;
  const prep = myEventPreps.find((entry) =>
    (entry.tasks ?? []).some((task) =>
      String(task.id) === taskId));
  const task = prep?.tasks.find((entry) =>
    String(entry.id) === taskId);
  if (!task) return;
  select.disabled = true;
  await eventPrepAction(() => supabase.rpc(
    RPCS.updateDatesEventPrepTask, {
      p_task: taskId, p_title: task.title,
      p_assignee: task.assigneeUsername || null,
      p_due: task.dueDate || null,
      p_status: select.value }),
    (data) => (data?.ok ? "" : EVENT_PREP.taskFailed));
});
eventPrepEl?.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  const pick = (selector, id) => eventPrepEl.querySelector(
    `[${selector}="${CSS.escape(id)}"]`);
  if (button.dataset.epList) {
    eventPrepList = button.dataset.epList;
    renderEventPrep();
    return;
  }
  if (button.dataset.epStatusFilter) {
    if (button.dataset.epStatusFilter
        === eventPrepStatusFilter) return;
    eventPrepStatusFilter =
      button.dataset.epStatusFilter;
    renderEventPrep();
    void supabase.rpc(
      RPCS.recordDatesEventPrepStatusFilter)
      .then(() => {}, () => {});
    return;
  }
  if (button.id === "eventPrepCreate") {
    const [kind, ref] = eventPrepDraft.source
      ? eventPrepDraft.source.split(/:(.+)/).filter(Boolean)
      : ["manual", null];
    button.disabled = true;
    const data = await eventPrepAction(() => supabase.rpc(
      RPCS.createDatesEventPrep, {
        p_title: kind === "manual"
          ? eventPrepDraft.title.trim() : null,
        p_date: kind === "manual"
          ? (eventPrepDraft.date || null) : null,
        p_source_kind: kind, p_source_ref: ref }),
      (result) => (result?.ok ? EVENT_PREP.created
        : EVENT_PREP.createFailed));
    if (data?.ok) {
      eventPrepDraft = { source: "", title: "", date: "" };
      eventPrepList = "mine";
      renderEventPrep();
    }
    return;
  }
  if (button.dataset.epRespond) {
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.respondDatesEventPrep, {
        p_prep: button.dataset.epRespond,
        p_accept: Boolean(button.dataset.epAccept) }),
      (data) => (!data?.ok ? EVENT_PREP.respondFailed
        : button.dataset.epAccept ? EVENT_PREP.accepted
          : EVENT_PREP.declined));
    return;
  }
  if (button.dataset.epInvite) {
    const id = button.dataset.epInvite;
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.inviteDatesEventPrepMember, {
        p_prep: id,
        p_username: (pick("data-ep-invite-input", id)?.value
          ?? "").trim().replace(/^@/, "") }),
      (data) => (data?.ok ? EVENT_PREP.invitedDone
        : EVENT_PREP.inviteFailed));
    return;
  }
  if (button.dataset.epRemove) {
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.removeDatesEventPrepMember, {
        p_prep: button.dataset.epRemove,
        p_username: button.dataset.epUser }),
      (data) => (data?.ok ? EVENT_PREP.removedMember
        : EVENT_PREP.removeFailed));
    return;
  }
  if (button.dataset.epTaskAdd) {
    const id = button.dataset.epTaskAdd;
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.addDatesEventPrepTask, {
        p_prep: id,
        p_title: pick("data-ep-task-input", id)?.value ?? "",
        p_assignee: pick("data-ep-assignee", id)?.value
          || null,
        p_due: pick("data-ep-due", id)?.value || null }),
      (data) => (data?.ok ? "" : EVENT_PREP.taskFailed));
    return;
  }
  if (button.dataset.epTaskDelete) {
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.deleteDatesEventPrepTask,
      { p_task: button.dataset.epTaskDelete }),
      (data) => (data?.ok ? "" : EVENT_PREP.taskFailed));
    return;
  }
  if (button.dataset.epCommentAdd) {
    const id = button.dataset.epCommentAdd;
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.addDatesEventPrepComment, {
        p_prep: id,
        p_body: pick("data-ep-comment-input", id)?.value
          ?? "" }),
      (data) => (data?.ok ? "" : EVENT_PREP.commentFailed));
    return;
  }
  if (button.dataset.epCommentDelete) {
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.deleteDatesEventPrepComment,
      { p_comment: button.dataset.epCommentDelete }),
      (data) => (data?.ok ? "" : EVENT_PREP.commentFailed));
    return;
  }
  if (button.dataset.epEdit) {
    eventPrepEditingId = button.dataset.epEdit;
    eventPrepStatus = "";
    renderEventPrep();
    return;
  }
  if (button.dataset.epEditCancel) {
    eventPrepEditingId = null;
    renderEventPrep();
    return;
  }
  if (button.dataset.epEditSave) {
    const id = button.dataset.epEditSave;
    button.disabled = true;
    const data = await eventPrepAction(() => supabase.rpc(
      RPCS.editDatesEventPrep, {
        p_prep: id,
        p_title: eventPrepEl.querySelector(
          `#epEditTitle-${CSS.escape(id)}`)?.value ?? "",
        p_date: eventPrepEl.querySelector(
          `#epEditDate-${CSS.escape(id)}`)?.value || null }),
      (result) => (result?.ok ? EVENT_PREP.edited
        : EVENT_PREP.editFailed));
    if (data?.ok) {
      eventPrepEditingId = null;
      renderEventPrep();
    }
    return;
  }
  if (button.dataset.epClose) {
    const closing = Boolean(button.dataset.epOpen);
    if (closing && !window.confirm(EVENT_PREP.closeConfirm))
      return;
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.setDatesEventPrepStatus, {
        p_prep: button.dataset.epClose,
        p_completed: closing }),
      (data) => (!data?.ok ? EVENT_PREP.closeFailed
        : closing ? EVENT_PREP.closedDone
          : EVENT_PREP.reopenedDone));
    return;
  }
  if (button.dataset.epLeave) {
    if (!window.confirm(EVENT_PREP.leaveConfirm)) return;
    button.disabled = true;
    await eventPrepAction(() => supabase.rpc(
      RPCS.leaveDatesEventPrep,
      { p_prep: button.dataset.epLeave }),
      (data) => (data?.ok ? EVENT_PREP.left
        : EVENT_PREP.leaveFailed));
  }
});

// Filter by type (DATES.typeFilter): plain-text choices; only the
// chosen kind colours the calendar. Summary and calendar download
// keep covering the whole year. Only a use count is recorded.
const TYPE_FILTER = DATES.typeFilter;
const typeFilterBox = document.querySelector("#datesTypeFilter");
function renderTypeFilter() {
  if (!typeFilterBox) return;
  typeFilterBox.hidden = !typeFilterEnabled;
  if (typeFilterBox.hidden) { typeFilterBox.replaceChildren(); return; }
  const label = document.createElement("span");
  label.textContent = TYPE_FILTER.label;
  const choices = [[TYPE_FILTER.allId, TYPE_FILTER.allLabel],
    ...Object.entries(DATE_TYPE_LABELS)];
  typeFilterBox.replaceChildren(label, ...choices.map(([id, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "dates-type-filter-choice";
    button.textContent = text;
    button.setAttribute("aria-pressed", String(typeFilter === id));
    button.addEventListener("click", () => {
      if (typeFilter === id) return;
      typeFilter = id;
      renderTypeFilter();
      render();
      void Promise.resolve(supabase.rpc(RPCS.recordDatesTypeFilter))
        .catch(() => {});
    });
    return button;
  }));
}

function render() {
  calendar.setAttribute("aria-busy", "false");
  const year = calendarYear;
  calendarYearLabel.textContent = String(year);
  const yearRows = dates.filter((item) => item.starts_on.slice(0, 4) === String(year) || (item.ends_on && item.ends_on.slice(0, 4) === String(year)));
  displayedYearRows = yearRows;
  updateCalendarDownloadButton();
  const dateMap = createDateMap(yearRows, year);
  const shownMap = typeFilterEnabled && typeFilter !== TYPE_FILTER.allId
    ? createDateMap(yearRows.filter((row) => row.date_type === typeFilter), year)
    : dateMap;
  const shownRows = typeFilterEnabled && typeFilter !== TYPE_FILTER.allId
    ? yearRows.filter((row) => row.date_type === typeFilter) : yearRows;
  calendar.replaceChildren(...Array.from({ length: 12 }, (_, month) => {
    const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
    const monthEnd = `${prefix}-${String(new Date(Date.UTC(year, month + 1, 0)).getUTCDate()).padStart(2, "0")}`;
    return renderMonth(year, month, shownMap, shownRows.filter((row) =>
      row.starts_on <= monthEnd
      && (row.ends_on || row.starts_on) >= `${prefix}-01`));
  }));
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
    .eq("key", SITE_SETTING_KEYS.datesTypeFilterEnabled).maybeSingle()
    .then(({ data, error }) => {
      if (!error) {
        typeFilterEnabled = data?.value !== "false";
        if (!typeFilterEnabled) typeFilter = TYPE_FILTER.allId;
        renderTypeFilter();
        render();
      }
    }, () => {});
  void supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.datesCopyEventEnabled).maybeSingle()
    .then(({ data, error }) => {
      if (!error) copyEventEnabled = data?.value !== "false";
    }, () => {});
  void supabase.from(TABLES.siteSettings).select("value")
    .eq("key", SITE_SETTING_KEYS.datesCopyMonthEnabled).maybeSingle()
    .then(({ data, error }) => {
      if (!error) { copyMonthEnabled = data?.value !== "false"; render(); }
    }, () => {});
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
  renderTypeFilter();
  render();
  renderCountdownOptions();
  renderPlanner();
  renderGroupPlan();
  renderEventPrep();
}

await loadDates();
void loadCountdown();
void loadPlanner();
void loadGroupPlan();
void loadEventPrep();
void watchTables([TABLES.academicDates], loadDates);
