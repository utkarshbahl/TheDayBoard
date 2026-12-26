// Loads the bus schedule the same way mess-menu-runtime.js loads the
// menu: built-in default first, then the cached copy, then the live
// Admin-edited schedule from Supabase site_settings (bus_schedule_data).
// The tables in bus-timings.html are empty shells rendered from this
// data; scripts/service-tables.js builds the route view and next-bus
// cards from them.
import {
  DEFAULT_BUS_SCHEDULE,
  isValidBusSchedule,
  renderBusTables,
} from "./bus-data.js";
import { rebuildServiceViews, watchTables } from "./live-updates.js";
import { TABLES, CHANNELS, STORAGE_KEYS, SITE_SETTING_KEYS, TIMEOUTS, RPCS, BUS, BUS_SHARE, BUS_LIVE } from "./config.js";

const weekdayTable = document.getElementById("weekdayScheduleSource");
const weekendTable = document.getElementById("weekendScheduleSource");
const CACHE_KEY = STORAGE_KEYS.busScheduleCache;

let currentSchedule = DEFAULT_BUS_SCHEDULE;
let shareEnabled = true;
let favouritesEnabled = true;
let plannerEnabled = true;
let savedTripsEnabled = true;
let commutePlannerEnabled = true;
let commuteViewRecorded = false;
let commuteCopyEnabled = true;
const shareButton = document.getElementById("busShareNext");
const copyButton = document.getElementById("busCopyNext");
const COPY_NEXT = BUS_SHARE.copyNext ?? {};
let copyEnabled = true;
const COPY_ROUTE = BUS.copyRoute ?? {};
let copyRouteEnabled = true;
const BOARD = BUS.arrivalBoard ?? {};
const BOARD_LABELS = BOARD.labels ?? {};
let arrivalBoardEnabled = true;
let boardViewRecorded = false;
const BOARD_COPY = BOARD.copy ?? {};
let copyBoardEnabled = true;

function applySchedule(schedule) {
  currentSchedule = schedule;
  renderBusTables(weekdayTable, weekendTable, schedule);
  renderArrivalBoard();
  renderPlanner();
  renderCommutePlanner();
  renderCommuteDiary();
  renderRideBuddy();
}

function formatShareTime(value) {
  const [hours, minutes] = value.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

// Pure text builder (unit-tested by extraction): the next few
// departures from campus and to campus, soonest first, duplicates
// in the schedule data collapsed, then the full-timetable link.
function buildBusShareText(schedule, now, dateLabel, url) {
  const entries = [...(schedule.weekday || []), ...(schedule.weekend || [])];
  const upcoming = (fromCampus) => {
    const seen = new Set();
    const found = [];
    for (let offset = 0; offset < BUS_SHARE.lookaheadDays; offset += 1) {
      const day = new Date(now);
      day.setDate(day.getDate() + offset);
      entries.forEach((entry) => {
        if (!entry.days?.includes(day.getDay())) return;
        // From-campus leaves the campus stop; to-campus arrives there.
        if (fromCampus
          ? entry.from !== BUS_SHARE.campusStop || entry.to === BUS_SHARE.campusStop
          : entry.to !== BUS_SHARE.campusStop || entry.from === BUS_SHARE.campusStop) return;
        const [hours, minutes] = entry.time.split(":").map(Number);
        const departure = new Date(day);
        departure.setHours(hours, minutes, 0, 0);
        if (departure < now) return;
        const key = `${departure.getTime()}|${entry.from}|${entry.to}`;
        if (seen.has(key)) return;
        seen.add(key);
        found.push({ ...entry, departure, offset });
      });
    }
    return found
      .sort((a, b) => a.departure - b.departure)
      .slice(0, BUS_SHARE.nextPerDirection);
  };
  const dayLabel = (item) => item.offset === 0
    ? BUS_SHARE.todayLabel
    : item.offset === 1
      ? BUS_SHARE.tomorrowLabel
      : BUS_SHARE.dayNames[item.departure.getDay()];
  const lines = [BUS_SHARE.heading.replace("{date}", dateLabel), ""];
  [[BUS_SHARE.fromCampusHeading, upcoming(true)],
   [BUS_SHARE.toCampusHeading, upcoming(false)]].forEach(([heading, items]) => {
    lines.push(heading);
    if (!items.length) lines.push(BUS_SHARE.noneLine);
    items.forEach((item) => lines.push(BUS_SHARE.departureLine
      .replace("{day}", dayLabel(item))
      .replace("{time}", formatShareTime(item.time))
      .replace("{from}", item.from)
      .replace("{to}", item.to)));
    lines.push("");
  });
  if (url) lines.push(BUS_SHARE.footer.replace("{url}", url));
  return lines.join("\n");
}

function syncShareButton() {
  if (shareButton) {
    shareButton.textContent = BUS_SHARE.buttonLabel;
    shareButton.hidden = !shareEnabled;
  }
  if (copyButton) {
    copyButton.textContent = COPY_NEXT.buttonLabel;
    copyButton.hidden = !copyEnabled;
  }
}

async function loadShareSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("key,value")
      .in("key", [SITE_SETTING_KEYS.busShareEnabled,
        SITE_SETTING_KEYS.busCopyNextEnabled,
        SITE_SETTING_KEYS.busCopyRouteEnabled]);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (row.key === SITE_SETTING_KEYS.busShareEnabled) {
          shareEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.busCopyNextEnabled) {
          copyEnabled = row.value !== "false";
        }
        if (row.key === SITE_SETTING_KEYS.busCopyRouteEnabled) {
          copyRouteEnabled = row.value !== "false";
          renderPlanner();
        }
      }
    }
  } catch (error) {
    console.warn("Bus share setting could not be loaded.", error);
  }
  syncShareButton();
}

shareButton?.addEventListener("click", async () => {
  if (!shareEnabled || !isValidBusSchedule(currentSchedule)) return;
  const now = new Date();
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "long", year: "numeric",
  }).format(now);
  const url = `${window.location.origin}${BUS_SHARE.path}`;
  const text = buildBusShareText(currentSchedule, now, dateLabel, url);
  const showFeedback = (label) => {
    shareButton.textContent = label;
    setTimeout(syncShareButton, BUS_SHARE.feedbackMs);
  };
  const recordShare = () => {
    // Count only (no personal data); fire-and-forget on a real share/copy.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordBusShare))
      .catch(() => {});
  };
  try {
    if (navigator.share) {
      await navigator.share({ title: BUS_SHARE.title, text });
      showFeedback(BUS_SHARE.sharedLabel);
    } else {
      await navigator.clipboard.writeText(text);
      showFeedback(BUS_SHARE.copiedLabel);
    }
    recordShare();
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error?.name !== "AbortError") showFeedback(BUS_SHARE.failedLabel);
  }
});


// Copy next buses (BUS_SHARE.copyNext): same text, clipboard only
// (never the share sheet, no link). Count-only, fire-and-forget.
copyButton?.addEventListener("click", async () => {
  if (!copyEnabled || !isValidBusSchedule(currentSchedule)) return;
  const now = new Date();
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "long", year: "numeric",
  }).format(now);
  const text = buildBusShareText(currentSchedule, now, dateLabel, null)
    .trimEnd();
  try {
    await navigator.clipboard.writeText(text);
    copyButton.textContent = COPY_NEXT.copiedLabel;
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordBusCopyNext))
      .catch(() => {});
  } catch {
    copyButton.textContent = COPY_NEXT.failedLabel;
  }
  setTimeout(syncShareButton, BUS_SHARE.feedbackMs);
});

// Copy route schedule (BUS.copyRoute): full plain-text schedule
// for one picked route, grouped by day set, clipboard only.
// Pure builder (unit-tested by extraction); "" when no direct bus.
function buildRouteScheduleText(schedule, from, to) {
  const entries = [...(schedule.weekday || []), ...(schedule.weekend || [])]
    .filter((entry) => entry.from === from && entry.to === to);
  if (!entries.length) return "";
  const groups = new Map();
  entries.forEach((entry) => {
    const days = [...new Set(entry.days || [])].sort((a, b) => a - b);
    const key = days.join(",");
    if (!groups.has(key)) groups.set(key, { days, times: new Set() });
    groups.get(key).times.add(entry.time);
  });
  const dayLabel = (days) => {
    if (days.length === 7) return COPY_ROUTE.everyDayLabel;
    if (days.join(",") === "1,2,3,4,5") return COPY_ROUTE.weekdayLabel;
    if (days.join(",") === "0,6") return COPY_ROUTE.weekendLabel;
    return days.map((day) => BUS.planner.dayNames[day])
      .join(COPY_ROUTE.daySeparator);
  };
  const lines = [COPY_ROUTE.heading
    .replace("{from}", from).replace("{to}", to), ""];
  [...groups.values()]
    .sort((a, b) => (a.days[0] ?? 0) - (b.days[0] ?? 0))
    .forEach((group) => lines.push(COPY_ROUTE.dayLine
      .replace("{days}", dayLabel(group.days))
      .replace("{times}", [...group.times].sort()
        .map(formatShareTime).join(COPY_ROUTE.timeSeparator))));
  return lines.join("\n");
}

// --- Trip planner (plain text, from the schedule; copy central in
// BUS.planner) --- Next direct departures from-stop -> to-stop; if
// none run, the next one-change option via another stop. Only
// departure times exist, so a change assumes the central ride +
// transfer minutes and is labelled as such.
const PLAN = BUS.planner;
const PLAN_LABELS = PLAN.labels;
function scheduleEntries() {
  return [...(currentSchedule.weekday || []), ...(currentSchedule.weekend || [])];
}
// Pure option builder (unit-tested by extraction).
function buildTripOptions(schedule, from, to, now) {
  const entries = [...(schedule.weekday || []), ...(schedule.weekend || [])];
  const departures = (a, b, after) => {
    const seen = new Set(); const found = [];
    for (let offset = 0; offset < PLAN.lookaheadDays; offset += 1) {
      const day = new Date(now); day.setDate(day.getDate() + offset);
      entries.forEach((entry) => {
        if (entry.from !== a || entry.to !== b || !entry.days?.includes(day.getDay())) return;
        const [hours, minutes] = entry.time.split(":").map(Number);
        const departure = new Date(day); departure.setHours(hours, minutes, 0, 0);
        if (departure < after) return;
        const key = `${departure.getTime()}|${a}|${b}`;
        if (seen.has(key)) return;
        seen.add(key);
        found.push({ from: a, to: b, time: entry.time, departure, offset });
      });
    }
    return found.sort((x, y) => x.departure - y.departure);
  };
  const direct = departures(from, to, now).slice(0, PLAN.maxOptions);
  if (direct.length) return direct.map((leg) => ({ legs: [leg] }));
  const vias = [...new Set(entries.flatMap((e) => [e.from, e.to]))]
    .filter((stop) => stop !== from && stop !== to);
  const options = [];
  vias.forEach((via) => {
    departures(from, via, now).slice(0, PLAN.maxOptions).forEach((first) => {
      const earliest = new Date(first.departure.getTime()
        + (PLAN.assumedRideMinutes + PLAN.minTransferMinutes) * 60000);
      const second = departures(via, to, earliest)[0];
      if (second) options.push({ via, legs: [first, second] });
    });
  });
  // One option per connection: the earliest first leg that still
  // catches that second bus is the only one worth showing.
  const seen = new Set();
  return options.sort((a, b) => a.legs[0].departure - b.legs[0].departure)
    .filter((option) => {
      const key = `${option.via}|${option.legs[1].departure.getTime()}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    })
    .slice(0, PLAN.maxOptions);
}
function plannerDayLabel(leg) {
  return leg.offset === 0 ? PLAN_LABELS.today
    : leg.offset === 1 ? PLAN_LABELS.tomorrow
      : PLAN.dayNames[leg.departure.getDay()];
}
// Saved trips (BUS.savedTrips): plain-text from/to pairs on this
// device only; tapping one refills the planner.
const SAVED = BUS.savedTrips.labels;
function loadSavedTrips() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.busSavedTrips) || "[]");
    return Array.isArray(saved) ? saved.filter((trip) =>
      trip && typeof trip.from === "string" && typeof trip.to === "string"
      && trip.from !== trip.to) : [];
  } catch { return []; }
}
function storeSavedTrips(trips) {
  try {
    localStorage.setItem(STORAGE_KEYS.busSavedTrips, JSON.stringify(trips));
  } catch { /* saved trips just will not persist on this device */ }
}
// Journey history (BUS.journeyHistory): own private saved/live
// trips with own stats, from the own-only RPC. Plain text under
// the planner; shown even if the planner is off, and a saved
// history still shows when recording is off so it can be cleared.
const HIST = BUS.journeyHistory;
const HIST_LABELS = HIST.labels;
const historyState = { entries: [], total: 0, stats: null,
  enabled: true, loaded: false, loading: false, failed: false,
  status: "" };
function fillHist(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);
}
function renderJourneyHistory() {
  const box = document.getElementById("busJourneyHistory");
  if (!box) return;
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "bus-planner-title";
  title.textContent = HIST_LABELS.title;
  const intro = document.createElement("p");
  intro.className = "bus-planner-hint";
  intro.textContent = HIST_LABELS.intro;
  box.append(title, intro);
  const line = (text) => {
    const el = document.createElement("p");
    el.className = "bus-planner-line"; el.textContent = text;
    box.append(el); return el;
  };
  if (historyState.failed && !historyState.entries.length) {
    line(HIST_LABELS.unavailable);
  } else if (historyState.loaded && !historyState.total) {
    line(HIST_LABELS.empty);
  }
  const stats = historyState.stats;
  if (stats && historyState.total) {
    line(fillHist(HIST_LABELS.statsLine, { total: stats.total,
      saved: stats.saved, live: stats.live, week: stats.thisWeek }));
    if (stats.topFrom && stats.topTo) {
      line(fillHist(stats.topCount === 1
        ? HIST_LABELS.topLineOne : HIST_LABELS.topLine,
        { from: stats.topFrom, to: stats.topTo, count: stats.topCount }));
    }
  }
  if (!historyState.enabled) line(HIST_LABELS.offNote);
  historyState.entries.forEach((entry) => {
    const when = new Date(entry.createdAt).toLocaleString("en-GB",
      { day: "numeric", month: "short", hour: "numeric",
        minute: "2-digit" });
    line(fillHist(entry.kind === "live"
      ? HIST_LABELS.liveLine : HIST_LABELS.savedLine,
      { when, from: entry.from, to: entry.to }));
  });
  if (historyState.total > historyState.entries.length) {
    line(fillHist(HIST_LABELS.showing,
      { shown: historyState.entries.length, total: historyState.total }));
    const more = document.createElement("button");
    more.type = "button"; more.className = "bus-planner-btn";
    more.textContent = HIST_LABELS.loadMore;
    more.addEventListener("click", () => void loadJourneyHistory(true));
    box.append(more);
  }
  if (historyState.total) {
    const clear = document.createElement("button");
    clear.type = "button"; clear.className = "bus-planner-btn";
    clear.textContent = HIST_LABELS.clearLabel;
    clear.addEventListener("click", async () => {
      try {
        const { supabase } = await import("./supabase.js");
        const { error } = await supabase.rpc(RPCS.clearBusJourneyHistory);
        if (error) throw error;
        historyState.entries = []; historyState.total = 0;
        historyState.stats = null; historyState.status = HIST_LABELS.cleared;
      } catch { historyState.status = HIST_LABELS.clearFailed; }
      renderJourneyHistory();
    });
    box.append(clear);
  }
  if (historyState.status) line(historyState.status);
}
async function loadJourneyHistory(append = false) {
  if (historyState.loading) return;
  if (historyState.loaded && !append) { renderJourneyHistory(); return; }
  historyState.loading = true;
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(RPCS.myBusJourneyHistory, {
      p_limit: HIST.pageSize,
      p_offset: append ? historyState.entries.length : 0 });
    if (error) throw error;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    historyState.entries = append
      ? historyState.entries.concat(entries) : entries;
    historyState.total = Number(data?.total) || 0;
    historyState.stats = data?.stats ?? null;
    historyState.enabled = data?.enabled !== false;
    historyState.loaded = true; historyState.failed = false;
  } catch { historyState.failed = true; }
  historyState.loading = false;
  renderJourneyHistory();
}
function refreshJourneyHistory() {
  historyState.loaded = false; historyState.status = "";
  void loadJourneyHistory();
}
function ensureJourneyHistory(anchor, after) {
  let box = document.getElementById("busJourneyHistory");
  if (!box) {
    box = document.createElement("section");
    box.id = "busJourneyHistory";
    box.className = "bus-planner";
    (after ?? anchor).after(box);
  }
  renderJourneyHistory();
  void loadJourneyHistory();
}
function renderPlanner() {
  const anchor = shareButton?.closest(".bus-share-row");
  if (!anchor) return;
  let box = document.getElementById("busTripPlanner");
  if (!plannerEnabled) {
    box?.remove(); ensureJourneyHistory(anchor); return;
  }
  const stops = scheduleStops();
  if (stops.length < 2) {
    box?.remove(); ensureJourneyHistory(anchor); return;
  }
  if (!box) {
    box = document.createElement("section");
    box.id = "busTripPlanner";
    box.className = "bus-planner";
    (document.getElementById("busArrivalBoard") ?? anchor).after(box);
  }
  const previous = {
    from: box.querySelector("[data-plan-from]")?.value,
    to: box.querySelector("[data-plan-to]")?.value,
  };
  const from = stops.includes(previous.from) ? previous.from : stops[0];
  const to = stops.includes(previous.to) && previous.to !== from
    ? previous.to : stops.find((stop) => stop !== from);
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "bus-planner-title"; title.textContent = PLAN_LABELS.title;
  const hint = document.createElement("p");
  hint.className = "bus-planner-hint"; hint.textContent = PLAN_LABELS.hint;
  const controls = document.createElement("div");
  controls.className = "bus-planner-controls";
  const makeSelect = (label, value, attr) => {
    const wrap = document.createElement("label");
    wrap.className = "bus-planner-field";
    wrap.append(document.createTextNode(label));
    const select = document.createElement("select");
    select.setAttribute(attr, "");
    stops.forEach((stop) => {
      const option = document.createElement("option");
      option.value = stop; option.textContent = stop;
      option.selected = stop === value;
      select.append(option);
    });
    wrap.append(select);
    return wrap;
  };
  const fromField = makeSelect(PLAN_LABELS.from, from, "data-plan-from");
  const toField = makeSelect(PLAN_LABELS.to, to, "data-plan-to");
  const swap = document.createElement("button");
  swap.type = "button"; swap.className = "bus-planner-btn";
  swap.textContent = PLAN_LABELS.swap;
  const plan = document.createElement("button");
  plan.type = "button"; plan.className = "bus-planner-btn";
  plan.textContent = PLAN_LABELS.plan;
  const save = document.createElement("button");
  save.type = "button"; save.className = "bus-planner-btn";
  save.textContent = SAVED.save;
  save.hidden = !savedTripsEnabled;
  const copyRoute = document.createElement("button");
  copyRoute.type = "button"; copyRoute.className = "bus-planner-btn";
  copyRoute.textContent = COPY_ROUTE.buttonLabel;
  copyRoute.hidden = !copyRouteEnabled;
  copyRoute.addEventListener("click", async () => {
    if (!copyRouteEnabled || !isValidBusSchedule(currentSchedule)) return;
    const a = box.querySelector("[data-plan-from]").value;
    const b = box.querySelector("[data-plan-to]").value;
    const text = a === b ? "" : buildRouteScheduleText(currentSchedule, a, b);
    if (!text) {
      copyRoute.textContent = COPY_ROUTE.noneLabel;
    } else {
      try {
        await navigator.clipboard.writeText(text);
        copyRoute.textContent = COPY_ROUTE.copiedLabel;
        void import("./supabase.js")
          .then(({ supabase }) => supabase.rpc(RPCS.recordBusCopyRoute))
          .catch(() => {});
      } catch {
        copyRoute.textContent = COPY_ROUTE.failedLabel;
      }
    }
    setTimeout(() => {
      copyRoute.textContent = COPY_ROUTE.buttonLabel;
    }, BUS_SHARE.feedbackMs);
  });
  controls.append(fromField, swap, toField, plan, save, copyRoute);
  const results = document.createElement("div");
  results.className = "bus-planner-results";
  results.setAttribute("aria-live", "polite");
  const show = () => {
    const a = box.querySelector("[data-plan-from]").value;
    const b = box.querySelector("[data-plan-to]").value;
    results.replaceChildren();
    if (a === b) {
      const line = document.createElement("p");
      line.className = "bus-planner-line"; line.textContent = PLAN_LABELS.sameStop;
      results.append(line); return;
    }
    const options = buildTripOptions(currentSchedule, a, b, new Date());
    if (!options.length) {
      const line = document.createElement("p");
      line.className = "bus-planner-line"; line.textContent = PLAN_LABELS.none;
      results.append(line); return;
    }
    options.forEach((option) => {
      const [first, second] = option.legs;
      const line = document.createElement("p");
      line.className = "bus-planner-line";
      line.textContent = second
        ? PLAN_LABELS.viaLine
          .replace("{day}", plannerDayLabel(first)).replace("{time}", formatShareTime(first.time))
          .replaceAll("{from}", first.from).replaceAll("{via}", option.via)
          .replace("{day2}", plannerDayLabel(second)).replace("{time2}", formatShareTime(second.time))
          .replaceAll("{to}", second.to)
        : PLAN_LABELS.directLine
          .replace("{day}", plannerDayLabel(first)).replace("{time}", formatShareTime(first.time))
          .replaceAll("{from}", first.from).replaceAll("{to}", first.to);
      results.append(line);
    });
  };
  swap.addEventListener("click", () => {
    const a = box.querySelector("[data-plan-from]");
    const b = box.querySelector("[data-plan-to]");
    [a.value, b.value] = [b.value, a.value];
    show();
  });
  plan.addEventListener("click", () => {
    show();
    // Count only (no stops recorded); fire-and-forget on a real plan.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordBusTripPlan))
      .catch(() => {});
  });
  [fromField, toField].forEach((field) =>
    field.querySelector("select").addEventListener("change", show));
  const savedBox = document.createElement("div");
  savedBox.className = "bus-saved-trips";
  const renderSaved = () => {
    savedBox.replaceChildren();
    if (!savedTripsEnabled) return;
    const trips = loadSavedTrips()
      .filter((trip) => stops.includes(trip.from) && stops.includes(trip.to));
    if (!trips.length) return;
    const heading = document.createElement("p");
    heading.className = "bus-planner-title";
    heading.textContent = SAVED.title;
    savedBox.append(heading);
    trips.forEach((trip) => {
      const row = document.createElement("p");
      row.className = "bus-saved-trip";
      const use = document.createElement("button");
      use.type = "button"; use.className = "bus-planner-btn bus-saved-trip-use";
      use.textContent = SAVED.line
        .replace("{from}", trip.from).replace("{to}", trip.to);
      use.addEventListener("click", () => {
        box.querySelector("[data-plan-from]").value = trip.from;
        box.querySelector("[data-plan-to]").value = trip.to;
        show();
      });
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "bus-planner-btn";
      remove.textContent = SAVED.remove;
      remove.setAttribute("aria-label",
        `${SAVED.remove} ${use.textContent}`);
      remove.addEventListener("click", () => {
        storeSavedTrips(loadSavedTrips().filter((item) =>
          !(item.from === trip.from && item.to === trip.to)));
        renderSaved(); renderCommutePlanner();
      });
      row.append(use, remove);
      savedBox.append(row);
    });
  };
  save.addEventListener("click", () => {
    if (!savedTripsEnabled) return;
    const a = box.querySelector("[data-plan-from]").value;
    const b = box.querySelector("[data-plan-to]").value;
    if (a === b) { show(); return; }
    const trips = loadSavedTrips();
    const exists = trips.some((trip) => trip.from === a && trip.to === b);
    save.textContent = exists ? SAVED.alreadySaved : SAVED.saved;
    setTimeout(() => { save.textContent = SAVED.save; }, BUS_SHARE.feedbackMs);
    if (exists) return;
    trips.push({ from: a, to: b });
    storeSavedTrips(trips);
    renderSaved(); renderCommutePlanner();
    // Count only for Admin; the journey itself goes only into
    // your own private history. Fire-and-forget on a real save.
    void import("./supabase.js")
      .then(async ({ supabase }) => {
        await supabase.rpc(RPCS.recordBusSavedTrip);
        await supabase.rpc(RPCS.recordBusJourney,
          { p_kind: "saved", p_from: a, p_to: b });
        refreshJourneyHistory();
      })
      .catch(() => {});
  });
  box.append(title, hint, controls, results, savedBox);
  renderSaved();
  show();
  ensureJourneyHistory(anchor, box);
}

// Weekly commute planner (BUS.commutePlanner): your own saved
// routes across the whole week. Pure builder (unit-tested by
// extraction): per route, Monday-first days with sorted unique
// departure times, weekly total and next departure from now.
const COMMUTE = BUS.commutePlanner ?? {};
const COMMUTE_LABELS = COMMUTE.labels ?? {};
function buildWeeklyCommute(schedule, trips, now) {
  const entries = [...(schedule.weekday || []), ...(schedule.weekend || [])];
  const order = COMMUTE.weekOrder ?? [1, 2, 3, 4, 5, 6, 0];
  const routes = (trips ?? []).map((trip) => {
    const days = order.map((day) => {
      const times = [...new Set(entries
        .filter((e) => e.from === trip.from && e.to === trip.to
          && e.days?.includes(day))
        .map((e) => e.time))].sort();
      return { day, times, count: times.length,
        first: times[0] ?? null, last: times[times.length - 1] ?? null };
    });
    let next = null;
    for (let offset = 0; offset < (PLAN.lookaheadDays ?? 7) && !next; offset += 1) {
      const date = new Date(now); date.setDate(date.getDate() + offset);
      const times = days.find((d) => d.day === date.getDay())?.times ?? [];
      for (const time of times) {
        const [h, m] = time.split(":").map(Number);
        const departure = new Date(date); departure.setHours(h, m, 0, 0);
        if (departure >= now) { next = { time, departure, offset }; break; }
      }
    }
    return { from: trip.from, to: trip.to, days, next,
      total: days.reduce((sum, d) => sum + d.count, 0) };
  });
  const byDay = order.map((day) => ({ day,
    count: routes.reduce((sum, r) =>
      sum + (r.days.find((d) => d.day === day)?.count ?? 0), 0) }));
  const busiest = byDay.reduce((best, d) =>
    d.count > (best?.count ?? -1) ? d : best, null);
  return { routes, busiest,
    departures: routes.reduce((sum, r) => sum + r.total, 0) };
}
// Copy commute planner (BUS.commutePlanner.copy): the weekly
// commute summary as plain text, clipboard only. Pure builder
// (unit-tested by extraction) reusing the panel's own labels.
const COMMUTE_COPY = COMMUTE.copy ?? {};
function buildCommuteCopyText(week) {
  const fill = (tpl, vals) => Object.entries(vals).reduce(
    (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
  const lines = [COMMUTE_COPY.heading ?? "", "",
    fill(COMMUTE_LABELS.summaryLine, {
      routes: week.routes.length, departures: week.departures,
      day: PLAN.dayNames[week.busiest?.day ?? 1],
      count: week.busiest?.count ?? 0 })];
  for (const route of week.routes) {
    lines.push("", fill(COMMUTE_LABELS.routeLine, route),
      route.next ? fill(COMMUTE_LABELS.nextLine, {
        day: route.next.offset === 0 ? COMMUTE_LABELS.today
          : route.next.offset === 1 ? COMMUTE_LABELS.tomorrow
            : PLAN.dayNames[route.next.departure.getDay()],
        time: formatShareTime(route.next.time) })
        : COMMUTE_LABELS.nextNone ?? "");
    for (const d of route.days)
      lines.push(d.count ? fill(COMMUTE_LABELS.dayLine, {
        day: PLAN.dayNames[d.day], count: d.count,
        first: formatShareTime(d.first), last: formatShareTime(d.last) })
        : fill(COMMUTE_LABELS.dayNone, { day: PLAN.dayNames[d.day] }));
  }
  return lines.join("\n");
}
function renderCommutePlanner() {
  const anchor = shareButton?.closest(".bus-share-row");
  if (!anchor) return;
  let box = document.getElementById("busCommutePlanner");
  if (!commutePlannerEnabled || !savedTripsEnabled) {
    box?.remove(); return;
  }
  if (!box) {
    box = document.createElement("section");
    box.id = "busCommutePlanner";
    box.className = "bus-planner";
    const after = document.getElementById("busTripPlanner")
      ?? document.getElementById("busArrivalBoard") ?? anchor;
    after.after(box);
  }
  const fill = (tpl, vals) => Object.entries(vals).reduce(
    (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), tpl ?? "");
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "bus-planner-title";
  title.textContent = COMMUTE_LABELS.title ?? "";
  const hint = document.createElement("p");
  hint.className = "bus-planner-hint";
  hint.textContent = COMMUTE_LABELS.hint ?? "";
  box.append(title, hint);
  const line = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; box.append(el);
  };
  const stops = scheduleStops();
  const trips = loadSavedTrips()
    .filter((t) => stops.includes(t.from) && stops.includes(t.to));
  if (!trips.length) { line(COMMUTE_LABELS.empty ?? ""); return; }
  const week = buildWeeklyCommute(currentSchedule, trips, new Date());
  line(fill(COMMUTE_LABELS.summaryLine, {
    routes: week.routes.length, departures: week.departures,
    day: PLAN.dayNames[week.busiest?.day ?? 1],
    count: week.busiest?.count ?? 0 }));
  for (const route of week.routes) {
    line(fill(COMMUTE_LABELS.routeLine, route), "bus-planner-title");
    line(route.next ? fill(COMMUTE_LABELS.nextLine, {
      day: route.next.offset === 0 ? COMMUTE_LABELS.today
        : route.next.offset === 1 ? COMMUTE_LABELS.tomorrow
          : PLAN.dayNames[route.next.departure.getDay()],
      time: formatShareTime(route.next.time) })
      : COMMUTE_LABELS.nextNone ?? "");
    for (const d of route.days) {
      line(d.count ? fill(COMMUTE_LABELS.dayLine, {
        day: PLAN.dayNames[d.day], count: d.count,
        first: formatShareTime(d.first), last: formatShareTime(d.last) })
        : fill(COMMUTE_LABELS.dayNone, { day: PLAN.dayNames[d.day] }));
    }
  }
  if (commuteCopyEnabled) {
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "mess-favourites-remove";
    copy.textContent = COMMUTE_COPY.label ?? "";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(buildCommuteCopyText(week));
        copy.textContent = COMMUTE_COPY.copiedLabel ?? "";
        // Count only (never routes); on a real copy only.
        void import("./supabase.js")
          .then(({ supabase }) => supabase.rpc(
            RPCS.recordBusCommuteCopy,
            { p_routes: Math.min(trips.length,
                COMMUTE.maxRoutesCounted ?? 20) }))
          .catch(() => {});
      } catch {
        copy.textContent = COMMUTE_COPY.failedLabel ?? "";
      }
      setTimeout(() => { copy.textContent = COMMUTE_COPY.label ?? ""; },
        COMMUTE_COPY.feedbackMs ?? 2500);
    });
    box.append(copy);
  }
  if (!commuteViewRecorded) {
    commuteViewRecorded = true;
    // Count only (never routes); once per page load.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(
        RPCS.recordBusCommutePlannerView,
        { p_routes: Math.min(trips.length,
            COMMUTE.maxRoutesCounted ?? 20) }))
      .catch(() => {});
  }
}
// Personal commute diary (BUS.commuteDiary): log your own bus
// trips (route/date/departure time) in a private diary, quick
// picks from your saved trips and journey history, a usual-trip
// quick log, weekly summary and edit/delete of your own
// entries. Own-only RPCs; Admin sees counts only.
// Pure suggestion merge (unit-tested by extraction): saved
// trips first, then journey history, then server suggestions,
// deduped by route, capped by the central max.
const DIARY = BUS.commuteDiary ?? {};
const DIARY_LABELS = DIARY.labels ?? {};
const DIARY_COPY = DIARY.copy ?? {};
let commuteDiaryEnabled = true;
let commuteDiaryCopyEnabled = true;
const diaryState = { entries: [], total: 0, summary: null,
  usual: null, suggestions: [], enabled: true, loaded: false,
  loading: false, failed: false, signedOut: false, status: "",
  editingId: null, counted: false, form: null };
function mergeDiarySuggestions(saved, history, server, max) {
  const seen = new Set();
  const picks = [];
  for (const trip of [...(saved ?? []), ...(history ?? []),
      ...(server ?? [])]) {
    if (!trip?.from || !trip?.to || trip.from === trip.to) continue;
    const key = `${trip.from}|${trip.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picks.push({ from: trip.from, to: trip.to });
    if (picks.length >= (max ?? picks.length)) break;
  }
  return picks;
}
function diaryToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return { date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}` };
}
function diaryFill(text, values) {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
}
// Copy commute diary (BUS.commuteDiary.copy): own weekly summary
// and recent trips as plain text, clipboard only, no link. Pure
// builder (unit-tested by extraction).
function buildCommuteDiaryCopyText(summary, entries) {
  const lines = [DIARY_COPY.heading ?? "", ""];
  if (summary) {
    lines.push(DIARY_LABELS.summaryTitle ?? "");
    lines.push(diaryFill(DIARY_LABELS.summaryLine,
      { week: summary.weekTrips ?? 0, total: summary.total ?? 0 }));
    if (summary.usualTime) lines.push(diaryFill(
      DIARY_LABELS.usualDeparture,
      { time: formatShareTime(String(summary.usualTime).slice(0, 5)) }));
    if (summary.mostFrom && summary.mostTo) lines.push(diaryFill(
      DIARY_LABELS.mostRoute, { from: summary.mostFrom,
        to: summary.mostTo, count: summary.mostRouteCount ?? 0 }));
    if (summary.mostStop) lines.push(diaryFill(DIARY_LABELS.mostStop,
      { stop: summary.mostStop, count: summary.mostStopCount ?? 0 }));
    lines.push("");
  }
  lines.push(DIARY_COPY.recentTitle ?? "");
  for (const entry of entries ?? []) {
    lines.push(diaryFill(DIARY_LABELS.entryLine, {
      date: new Date(`${entry.date}T00:00:00`).toLocaleDateString(
        "en-GB", { day: "numeric", month: "short", year: "numeric" }),
      time: formatShareTime(String(entry.time ?? "").slice(0, 5)),
      from: entry.from, to: entry.to }));
  }
  return lines.join("\n");
}
function renderCommuteDiary() {
  const anchor = shareButton?.closest(".bus-share-row");
  if (!anchor) return;
  let box = document.getElementById("busCommuteDiary");
  if (!commuteDiaryEnabled || diaryState.enabled === false) {
    box?.remove(); return;
  }
  if (!box) {
    box = document.createElement("section");
    box.id = "busCommuteDiary";
    box.className = "bus-planner";
    const after = document.getElementById("busCommutePlanner")
      ?? document.getElementById("busJourneyHistory")
      ?? document.getElementById("busTripPlanner") ?? anchor;
    after.after(box);
  }
  // Keep whatever the person is typing across schedule reloads.
  const current = {
    from: box.querySelector("[data-diary-from]")?.value,
    to: box.querySelector("[data-diary-to]")?.value,
    date: box.querySelector("[data-diary-date]")?.value,
    time: box.querySelector("[data-diary-time]")?.value,
  };
  if (current.from) diaryState.form = current;
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "bus-planner-title";
  title.textContent = DIARY_LABELS.title ?? "";
  const intro = document.createElement("p");
  intro.className = "bus-planner-hint";
  intro.textContent = DIARY_LABELS.intro ?? "";
  box.append(title, intro);
  const line = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; box.append(el);
    return el;
  };
  const button = (label, onClick) => {
    const el = document.createElement("button");
    el.type = "button"; el.className = "bus-planner-btn";
    el.textContent = label;
    el.addEventListener("click", onClick);
    return el;
  };
  if (diaryState.signedOut) { line(DIARY_LABELS.signIn); return; }
  if (!diaryState.loaded && !diaryState.failed) {
    line(DIARY_LABELS.loading); return;
  }
  if (diaryState.failed && !diaryState.loaded) {
    line(DIARY_LABELS.unavailable); return;
  }
  const summary = diaryState.summary;
  if (summary && diaryState.total) {
    line(DIARY_LABELS.summaryTitle, "bus-planner-title");
    line(diaryFill(DIARY_LABELS.summaryLine,
      { week: summary.weekTrips ?? 0, total: summary.total ?? 0 }));
    if (summary.usualTime) line(diaryFill(
      DIARY_LABELS.usualDeparture,
      { time: formatShareTime(String(summary.usualTime).slice(0, 5)) }));
    if (summary.mostFrom && summary.mostTo) line(diaryFill(
      DIARY_LABELS.mostRoute, { from: summary.mostFrom,
        to: summary.mostTo, count: summary.mostRouteCount ?? 0 }));
    if (summary.mostStop) line(diaryFill(DIARY_LABELS.mostStop,
      { stop: summary.mostStop, count: summary.mostStopCount ?? 0 }));
  }
  if (commuteDiaryCopyEnabled && diaryState.total) {
    const copyDiaryButton = button(DIARY_COPY.label, async () => {
      try {
        await navigator.clipboard.writeText(buildCommuteDiaryCopyText(
          diaryState.summary, diaryState.entries));
        copyDiaryButton.textContent = DIARY_COPY.copiedLabel;
        // Count only (never routes/times); on a real copy only.
        void import("./supabase.js")
          .then(({ supabase }) => supabase.rpc(
            RPCS.recordBusCommuteDiaryCopy,
            { p_trips: diaryState.entries.length }))
          .catch(() => {});
      } catch {
        copyDiaryButton.textContent = DIARY_COPY.failedLabel;
      }
      setTimeout(() => {
        if (copyDiaryButton.isConnected) {
          copyDiaryButton.textContent = DIARY_COPY.label;
        }
      }, DIARY_COPY.feedbackMs);
    });
    box.append(copyDiaryButton);
  }
  if (diaryState.usual) {
    line(diaryFill(DIARY_LABELS.usualLine, {
      from: diaryState.usual.from, to: diaryState.usual.to,
      time: formatShareTime(
        String(diaryState.usual.time ?? "").slice(0, 5)) }));
    box.append(button(DIARY_LABELS.quickLog, async () => {
      const now = diaryToday();
      await saveDiaryEntry({ from: diaryState.usual.from,
        to: diaryState.usual.to, date: now.date, time: now.time,
        quick: true }, DIARY_LABELS.quickLogged);
    }));
  }
  const stops = scheduleStops();
  const picks = mergeDiarySuggestions(
    loadSavedTrips().filter((trip) =>
      stops.includes(trip.from) && stops.includes(trip.to)),
    historyState.entries, diaryState.suggestions,
    DIARY.maxSuggestions);
  if (picks.length) {
    line(DIARY_LABELS.suggestionsTitle, "bus-planner-title");
    const row = document.createElement("div");
    row.className = "bus-planner-controls";
    picks.forEach((pick) => row.append(button(
      diaryFill(DIARY_LABELS.suggestionLine, pick), () => {
        const fromEl = box.querySelector("[data-diary-from]");
        const toEl = box.querySelector("[data-diary-to]");
        if (fromEl) fromEl.value = pick.from;
        if (toEl) toEl.value = pick.to;
        diaryState.form = { ...(diaryState.form ?? {}),
          from: pick.from, to: pick.to };
      })));
    box.append(row);
  }
  const now = diaryToday();
  const form = diaryState.form ?? {};
  const controls = document.createElement("div");
  controls.className = "bus-planner-controls";
  const makeField = (label, control) => {
    const wrap = document.createElement("label");
    wrap.className = "bus-planner-field";
    wrap.append(document.createTextNode(label), control);
    return wrap;
  };
  const makeSelect = (attr, value) => {
    const select = document.createElement("select");
    select.setAttribute(attr, "");
    stops.forEach((stop) => {
      const option = document.createElement("option");
      option.value = stop; option.textContent = stop;
      option.selected = stop === value;
      select.append(option);
    });
    return select;
  };
  const fromValue = stops.includes(form.from) ? form.from : stops[0];
  const toValue = stops.includes(form.to) && form.to !== fromValue
    ? form.to : stops.find((stop) => stop !== fromValue);
  const dateInput = document.createElement("input");
  dateInput.type = "date"; dateInput.setAttribute("data-diary-date", "");
  dateInput.value = form.date || now.date;
  const timeInput = document.createElement("input");
  timeInput.type = "time"; timeInput.setAttribute("data-diary-time", "");
  timeInput.value = form.time || now.time;
  controls.append(
    makeField(DIARY_LABELS.from,
      makeSelect("data-diary-from", fromValue)),
    makeField(DIARY_LABELS.to, makeSelect("data-diary-to", toValue)),
    makeField(DIARY_LABELS.date, dateInput),
    makeField(DIARY_LABELS.time, timeInput),
    button(diaryState.editingId
      ? DIARY_LABELS.saveChanges : DIARY_LABELS.logTrip, async () => {
        const entry = {
          id: diaryState.editingId,
          from: box.querySelector("[data-diary-from]")?.value,
          to: box.querySelector("[data-diary-to]")?.value,
          date: box.querySelector("[data-diary-date]")?.value,
          time: box.querySelector("[data-diary-time]")?.value,
        };
        if (!entry.from || !entry.to || !entry.date || !entry.time) {
          diaryState.status = DIARY_LABELS.invalid;
          renderCommuteDiary(); return;
        }
        if (entry.from === entry.to) {
          diaryState.status = DIARY_LABELS.sameStop;
          renderCommuteDiary(); return;
        }
        await saveDiaryEntry(entry, diaryState.editingId
          ? DIARY_LABELS.updated : DIARY_LABELS.logged);
      }));
  if (diaryState.editingId) {
    controls.append(button(DIARY_LABELS.cancelEdit, () => {
      diaryState.editingId = null; diaryState.form = null;
      diaryState.status = ""; renderCommuteDiary();
    }));
  }
  box.append(controls);
  if (!diaryState.total) line(DIARY_LABELS.empty);
  diaryState.entries.forEach((entry) => {
    const row = document.createElement("p");
    row.className = "bus-saved-trip";
    const text = document.createElement("span");
    text.className = "bus-planner-line";
    text.textContent = diaryFill(DIARY_LABELS.entryLine, {
      date: new Date(`${entry.date}T00:00:00`).toLocaleDateString(
        "en-GB", { day: "numeric", month: "short", year: "numeric" }),
      time: formatShareTime(String(entry.time ?? "").slice(0, 5)),
      from: entry.from, to: entry.to });
    row.append(text,
      button(DIARY_LABELS.edit, () => {
        diaryState.editingId = entry.id;
        diaryState.form = { from: entry.from, to: entry.to,
          date: entry.date, time: String(entry.time ?? "").slice(0, 5) };
        diaryState.status = ""; renderCommuteDiary();
      }),
      button(DIARY_LABELS.remove, async () => {
        try {
          const { supabase } = await import("./supabase.js");
          const { data, error } = await supabase.rpc(
            RPCS.deleteBusCommuteDiary, { p_id: entry.id });
          if (error || data?.ok === false) throw error ?? new Error("no");
          if (diaryState.editingId === entry.id) {
            diaryState.editingId = null; diaryState.form = null;
          }
          diaryState.status = DIARY_LABELS.deleted;
          diaryState.loaded = false;
          await loadCommuteDiary();
        } catch {
          diaryState.status = DIARY_LABELS.actionFailed;
          renderCommuteDiary();
        }
      }));
    box.append(row);
  });
  if (diaryState.total > diaryState.entries.length) {
    line(diaryFill(DIARY_LABELS.showing,
      { shown: diaryState.entries.length, total: diaryState.total }));
    box.append(button(DIARY_LABELS.loadMore,
      () => void loadCommuteDiary(true)));
  }
  if (diaryState.status) line(diaryState.status);
}
async function saveDiaryEntry(entry, successLabel) {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(
      RPCS.saveBusCommuteDiary, {
        p_id: entry.id ?? null, p_from: entry.from, p_to: entry.to,
        p_date: entry.date, p_time: entry.time,
        p_quick: entry.quick === true });
    if (error || data?.ok === false) throw error ?? new Error("no");
    diaryState.editingId = null; diaryState.form = null;
    diaryState.status = successLabel;
    diaryState.loaded = false;
    await loadCommuteDiary();
  } catch {
    diaryState.status = DIARY_LABELS.actionFailed;
    renderCommuteDiary();
  }
}
async function loadCommuteDiary(append = false) {
  if (diaryState.loading) return;
  if (diaryState.loaded && !append) { renderCommuteDiary(); return; }
  diaryState.loading = true;
  try {
    const { supabase } = await import("./supabase.js");
    const { data: session } = await supabase.auth.getSession();
    if (!session?.session?.user) {
      diaryState.signedOut = true; diaryState.loaded = true;
      diaryState.loading = false; renderCommuteDiary(); return;
    }
    diaryState.signedOut = false;
    const countView = !diaryState.counted && !append;
    const { data, error } = await supabase.rpc(
      RPCS.myBusCommuteDiary, {
        p_limit: DIARY.pageSize,
        p_offset: append ? diaryState.entries.length : 0,
        p_count_view: countView });
    if (error) throw error;
    if (countView) diaryState.counted = true;
    diaryState.enabled = data?.enabled !== false;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    diaryState.entries = append
      ? diaryState.entries.concat(entries) : entries;
    diaryState.total = Number(data?.total) || 0;
    diaryState.summary = data?.summary ?? null;
    diaryState.usual = data?.usual ?? null;
    diaryState.suggestions = Array.isArray(data?.suggestions)
      ? data.suggestions : [];
    diaryState.loaded = true; diaryState.failed = false;
  } catch { diaryState.failed = true; }
  diaryState.loading = false;
  renderCommuteDiary();
}
async function loadCommuteDiarySetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings).select("key,value")
      .in("key", [SITE_SETTING_KEYS.busCommuteDiaryEnabled,
        SITE_SETTING_KEYS.busCommuteDiaryCopyEnabled]);
    if (!error && Array.isArray(data)) for (const row of data) {
      if (row.key === SITE_SETTING_KEYS.busCommuteDiaryEnabled)
        commuteDiaryEnabled = row.value !== "false";
      if (row.key === SITE_SETTING_KEYS.busCommuteDiaryCopyEnabled)
        commuteDiaryCopyEnabled = row.value !== "false";
    }
  } catch (error) {
    console.warn("Bus commute diary setting could not be loaded.", error);
  }
  renderCommuteDiary();
  if (commuteDiaryEnabled) void loadCommuteDiary();
}

// Ride buddy matching (BUS.rideBuddy): signed-in people post
// their own ride plan (central bus stops, date, earliest/
// latest window, plain note), browse/search active plans
// and see matches ranked by same route+direction, same
// date and overlapping window with a plain reason. Message
// opens the existing private conversation (people.js
// pattern). Own-only writes via RPCs; expired plans are
// hidden server-side; no live location here.
// Pure helpers (unit-tested by extraction): window overlap
// in minutes, match ranking (best overlap per plan, then
// soonest), and browse search by @username/stop/note/date.
const RIDE = BUS.rideBuddy ?? {};
const RIDE_LABELS = RIDE.labels ?? {};
let rideBuddyEnabled = true;
let rideDateFilterEnabled = true;
const RIDE_DATE = RIDE.dateFilter ?? {};
let rideBuddyChannel = null;
const rideState = { plans: [], mine: [], loaded: false,
  loading: false, failed: false, signedOut: false,
  status: "", editingId: null, form: null, search: "",
  counted: false, userId: null, busy: false,
  dateFilter: "all" };
function rideBuddyMinutes(time) {
  const [hours, minutes] = String(time ?? "").split(":")
    .map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes)
    ? hours * 60 + minutes : null;
}
function rideBuddyTimeLabel(minutes) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:`
    + `${pad(minutes % 60)}`;
}
function rankRideBuddyMatches(mine, plans) {
  const matches = [];
  for (const plan of plans ?? []) {
    let best = null;
    for (const own of mine ?? []) {
      if (own.status !== "active"
          || own.from !== plan.from || own.to !== plan.to
          || own.date !== plan.date) continue;
      const start = Math.max(rideBuddyMinutes(own.earliest),
        rideBuddyMinutes(plan.earliest));
      const end = Math.min(rideBuddyMinutes(own.latest),
        rideBuddyMinutes(plan.latest));
      if (start === null || end === null || start > end) {
        continue;
      }
      if (!best || end - start > best.overlapMinutes) {
        best = { plan, overlapStart: start, overlapEnd: end,
          overlapMinutes: end - start };
      }
    }
    if (best) matches.push(best);
  }
  return matches.sort((a, b) =>
    b.overlapMinutes - a.overlapMinutes
    || String(a.plan.date).localeCompare(String(b.plan.date))
    || String(a.plan.earliest)
      .localeCompare(String(b.plan.earliest))
    || String(a.plan.username ?? "")
      .localeCompare(String(b.plan.username ?? "")));
}
function filterRideBuddyPlans(plans, query) {
  const needle = String(query ?? "").trim()
    .toLocaleLowerCase().replace(/^@/, "");
  if (!needle) return [...(plans ?? [])];
  return (plans ?? []).filter((plan) => [
    plan.username, plan.from, plan.to, plan.note, plan.date,
  ].some((value) => String(value ?? "")
    .toLocaleLowerCase().includes(needle)));
}
// Date filter (BUS.rideBuddy.dateFilter): plain
// All/Today/Tomorrow/This week in campus time, composing
// with browse, search and matches. Pure helpers
// (unit-tested by extraction).
function rideBuddyIstDate(now, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone ?? "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now ?? new Date());
}
function filterRideBuddyByDate(plans, filter, today,
    weekDays) {
  if (!filter || filter === "all") return [...(plans ?? [])];
  const base = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return [...(plans ?? [])];
  const iso = (offset) => new Date(base.getTime()
    + offset * 86400000).toISOString().slice(0, 10);
  const wanted = filter === "today" ? [iso(0)]
    : filter === "tomorrow" ? [iso(1)]
    : Array.from({ length: weekDays ?? 7 },
        (_, i) => iso(i));
  return (plans ?? []).filter((plan) =>
    wanted.includes(plan.date));
}
function rideDateLabel(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString(
    "en-GB", { weekday: "short", day: "numeric",
      month: "short" });
}
function ridePlanLine(plan, withUsername) {
  const values = { username: plan.username ?? "",
    date: rideDateLabel(plan.date),
    earliest: formatShareTime(String(plan.earliest).slice(0, 5)),
    latest: formatShareTime(String(plan.latest).slice(0, 5)),
    from: plan.from, to: plan.to, note: plan.note ?? "" };
  const template = withUsername
    ? (plan.note ? RIDE_LABELS.matchLineWithNote
        : RIDE_LABELS.matchLine)
    : (plan.note ? RIDE_LABELS.planLineWithNote
        : RIDE_LABELS.planLine);
  return diaryFill(template, values);
}
function renderRideBuddy() {
  const anchor = shareButton?.closest(".bus-share-row");
  if (!anchor) return;
  let box = document.getElementById("busRideBuddy");
  if (!rideBuddyEnabled) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("section");
    box.id = "busRideBuddy";
    box.className = "bus-planner";
    const after = document.getElementById("busCommuteDiary")
      ?? document.getElementById("busCommutePlanner")
      ?? document.getElementById("busJourneyHistory")
      ?? document.getElementById("busTripPlanner") ?? anchor;
    after.after(box);
  }
  // Keep whatever the person is typing across live reloads.
  const current = {
    from: box.querySelector("[data-ride-from]")?.value,
    to: box.querySelector("[data-ride-to]")?.value,
    date: box.querySelector("[data-ride-date]")?.value,
    earliest: box.querySelector("[data-ride-earliest]")?.value,
    latest: box.querySelector("[data-ride-latest]")?.value,
    note: box.querySelector("[data-ride-note]")?.value,
  };
  if (current.from) rideState.form = current;
  const searchValue = box.querySelector("[data-ride-search]")
    ?.value;
  if (searchValue !== undefined) rideState.search = searchValue;
  const focusedSearch = document.activeElement
    === box.querySelector("[data-ride-search]");
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "bus-planner-title";
  title.textContent = RIDE_LABELS.title ?? "";
  const intro = document.createElement("p");
  intro.className = "bus-planner-hint";
  intro.textContent = RIDE_LABELS.intro ?? "";
  box.append(title, intro);
  const line = (text, cls = "bus-planner-line") => {
    const el = document.createElement("p");
    el.className = cls; el.textContent = text; box.append(el);
    return el;
  };
  const button = (label, onClick) => {
    const el = document.createElement("button");
    el.type = "button"; el.className = "bus-planner-btn";
    el.textContent = label ?? "";
    el.disabled = rideState.busy;
    el.addEventListener("click", onClick);
    return el;
  };
  if (rideState.signedOut) { line(RIDE_LABELS.signIn); return; }
  if (!rideState.loaded && !rideState.failed) {
    line(RIDE_LABELS.loading); return;
  }
  if (rideState.failed && !rideState.loaded) {
    line(RIDE_LABELS.failed); return;
  }
  const stops = scheduleStops();
  const now = diaryToday();
  const form = rideState.form ?? {};
  const controls = document.createElement("div");
  controls.className = "bus-planner-controls";
  const makeField = (label, control) => {
    const wrap = document.createElement("label");
    wrap.className = "bus-planner-field";
    wrap.append(document.createTextNode(label ?? ""), control);
    return wrap;
  };
  const makeSelect = (attr, value) => {
    const select = document.createElement("select");
    select.setAttribute(attr, "");
    stops.forEach((stop) => {
      const option = document.createElement("option");
      option.value = stop; option.textContent = stop;
      option.selected = stop === value;
      select.append(option);
    });
    return select;
  };
  const fromValue = stops.includes(form.from)
    ? form.from : stops[0];
  const toValue = stops.includes(form.to)
      && form.to !== fromValue
    ? form.to : stops.find((stop) => stop !== fromValue);
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.setAttribute("data-ride-date", "");
  dateInput.min = now.date;
  const maxDate = new Date(`${now.date}T00:00:00`);
  maxDate.setDate(maxDate.getDate()
    + (RIDE.maxAdvanceDays ?? 30));
  dateInput.max = maxDate.toISOString().slice(0, 10);
  dateInput.value = form.date || now.date;
  const earliestInput = document.createElement("input");
  earliestInput.type = "time";
  earliestInput.setAttribute("data-ride-earliest", "");
  earliestInput.value = form.earliest || now.time;
  const latestInput = document.createElement("input");
  latestInput.type = "time";
  latestInput.setAttribute("data-ride-latest", "");
  latestInput.value = form.latest || now.time;
  const noteInput = document.createElement("input");
  noteInput.type = "text";
  noteInput.setAttribute("data-ride-note", "");
  noteInput.placeholder = RIDE_LABELS.notePlaceholder ?? "";
  noteInput.maxLength = RIDE.noteMaxLength ?? 200;
  noteInput.value = form.note ?? "";
  controls.append(
    makeField(RIDE_LABELS.from,
      makeSelect("data-ride-from", fromValue)),
    makeField(RIDE_LABELS.to,
      makeSelect("data-ride-to", toValue)),
    makeField(RIDE_LABELS.date, dateInput),
    makeField(RIDE_LABELS.earliest, earliestInput),
    makeField(RIDE_LABELS.latest, latestInput),
    makeField(RIDE_LABELS.note, noteInput),
    button(rideState.busy
      ? RIDE_LABELS.posting
      : rideState.editingId
        ? RIDE_LABELS.saveChanges : RIDE_LABELS.post,
    () => void saveRidePlan(box)));
  if (rideState.editingId) {
    controls.append(button(RIDE_LABELS.cancelEdit, () => {
      rideState.editingId = null; rideState.form = null;
      rideState.status = ""; renderRideBuddy();
    }));
  }
  box.append(controls);
  if (rideState.status) line(rideState.status);
  line(RIDE_LABELS.mineTitle, "bus-planner-title");
  if (!rideState.mine.length) line(RIDE_LABELS.mineEmpty);
  rideState.mine.forEach((plan) => {
    const row = document.createElement("p");
    row.className = "bus-saved-trip";
    const text = document.createElement("span");
    text.className = "bus-planner-line";
    text.textContent = ridePlanLine(plan, false)
      + (plan.status === "cancelled"
        ? ` \u00b7 ${RIDE_LABELS.cancelledTag}` : "");
    row.append(text,
      button(RIDE_LABELS.edit, () => {
        rideState.editingId = plan.id;
        rideState.form = { from: plan.from, to: plan.to,
          date: plan.date,
          earliest: String(plan.earliest).slice(0, 5),
          latest: String(plan.latest).slice(0, 5),
          note: plan.note ?? "" };
        rideState.status = ""; renderRideBuddy();
      }),
      plan.status === "cancelled"
        ? button(RIDE_LABELS.makeActive,
            () => void actRidePlan(plan, "activate",
              RIDE_LABELS.activated))
        : button(RIDE_LABELS.cancelPlan,
            () => void actRidePlan(plan, "cancel",
              RIDE_LABELS.cancelled)),
      button(RIDE_LABELS.deletePlan,
        () => void actRidePlan(plan, "delete",
          RIDE_LABELS.deleted)));
    box.append(row);
  });
  const rideToday = rideBuddyIstDate(new Date(),
    RIDE_DATE.timeZone);
  const dateFiltered = (plans) => rideDateFilterEnabled
    ? filterRideBuddyByDate(plans, rideState.dateFilter,
        rideToday, RIDE_DATE.weekDays)
    : plans;
  if (rideDateFilterEnabled) {
    const filterRow = document.createElement("div");
    filterRow.className = "bus-planner-controls";
    filterRow.setAttribute("aria-label", RIDE_DATE.label ?? "");
    (RIDE_DATE.options ?? []).forEach(([value, label]) => {
      const choice = button(label, () => {
        if (rideState.dateFilter === value) return;
        rideState.dateFilter = value;
        renderRideBuddy();
        void import("./supabase.js").then(({ supabase }) =>
          supabase.rpc(RPCS.recordBusRideBuddyDateFilter))
          .catch(() => {});
      });
      choice.setAttribute("aria-pressed",
        String(rideState.dateFilter === value));
      filterRow.append(choice);
    });
    box.append(filterRow);
  }
  const allMatches = rankRideBuddyMatches(
    rideState.mine, rideState.plans);
  const matches = allMatches.filter((match) =>
    dateFiltered([match.plan]).length);
  line(RIDE_LABELS.matchesTitle, "bus-planner-title");
  if (!matches.length) line(rideDateFilterEnabled
      && rideState.dateFilter !== "all" && allMatches.length
    ? RIDE_DATE.empty : RIDE_LABELS.matchesEmpty);
  matches.forEach((match) => {
    const row = document.createElement("p");
    row.className = "bus-saved-trip";
    const text = document.createElement("span");
    text.className = "bus-planner-line";
    text.textContent = ridePlanLine(match.plan, true);
    const reason = document.createElement("span");
    reason.className = "bus-planner-line";
    reason.textContent = diaryFill(RIDE_LABELS.matchReason, {
      start: formatShareTime(
        rideBuddyTimeLabel(match.overlapStart)),
      end: formatShareTime(
        rideBuddyTimeLabel(match.overlapEnd)) });
    row.append(text, reason,
      button(RIDE_LABELS.message,
        () => void messageRideBuddy(match.plan)));
    box.append(row);
  });
  line(RIDE_LABELS.browseTitle, "bus-planner-title");
  const searchRow = document.createElement("div");
  searchRow.className = "bus-planner-controls";
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.setAttribute("data-ride-search", "");
  searchInput.placeholder = RIDE_LABELS.searchPlaceholder ?? "";
  searchInput.setAttribute("aria-label",
    RIDE_LABELS.searchLabel ?? "");
  searchInput.maxLength = RIDE.searchMaxLength ?? 80;
  searchInput.value = rideState.search ?? "";
  searchInput.addEventListener("input", () => {
    rideState.search = searchInput.value;
    renderRideBuddy();
  });
  searchRow.append(searchInput);
  box.append(searchRow);
  const shown = dateFiltered(filterRideBuddyPlans(
    rideState.plans, rideState.search));
  if (!rideState.plans.length) line(RIDE_LABELS.browseEmpty);
  else if (!shown.length) line(rideDateFilterEnabled
      && rideState.dateFilter !== "all"
      && !rideState.search.trim()
    ? RIDE_DATE.empty : RIDE_LABELS.searchEmpty);
  shown.forEach((plan) => {
    const row = document.createElement("p");
    row.className = "bus-saved-trip";
    const text = document.createElement("span");
    text.className = "bus-planner-line";
    text.textContent = ridePlanLine(plan, true);
    row.append(text,
      button(RIDE_LABELS.message,
        () => void messageRideBuddy(plan)));
    box.append(row);
  });
  if (focusedSearch) {
    const again = box.querySelector("[data-ride-search]");
    if (again) {
      again.focus();
      again.setSelectionRange(again.value.length,
        again.value.length);
    }
  }
}
async function saveRidePlan(box) {
  const plan = {
    id: rideState.editingId,
    from: box.querySelector("[data-ride-from]")?.value,
    to: box.querySelector("[data-ride-to]")?.value,
    date: box.querySelector("[data-ride-date]")?.value,
    earliest: box.querySelector("[data-ride-earliest]")?.value,
    latest: box.querySelector("[data-ride-latest]")?.value,
    note: box.querySelector("[data-ride-note]")?.value ?? "",
  };
  if (!plan.from || !plan.to || plan.from === plan.to
      || !plan.date || !plan.earliest || !plan.latest
      || plan.earliest > plan.latest) {
    rideState.status = RIDE_LABELS.invalid;
    renderRideBuddy(); return;
  }
  rideState.busy = true; renderRideBuddy();
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(
      RPCS.saveBusRideBuddyPlan, {
        p_id: plan.id ?? null, p_from: plan.from,
        p_to: plan.to, p_date: plan.date,
        p_earliest: plan.earliest, p_latest: plan.latest,
        p_note: plan.note });
    if (error || data?.ok === false) {
      throw error ?? new Error("no");
    }
    rideState.status = plan.id
      ? RIDE_LABELS.saved : RIDE_LABELS.posted;
    rideState.editingId = null; rideState.form = null;
    rideState.busy = false;
    await loadRideBuddy();
  } catch {
    rideState.busy = false;
    rideState.status = RIDE_LABELS.postFailed;
    renderRideBuddy();
  }
}
async function actRidePlan(plan, action, doneLabel) {
  rideState.busy = true; renderRideBuddy();
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(
      RPCS.actBusRideBuddyPlan,
      { p_id: plan.id, p_action: action });
    if (error || data?.ok === false) {
      throw error ?? new Error("no");
    }
    if (rideState.editingId === plan.id
        && action === "delete") {
      rideState.editingId = null; rideState.form = null;
    }
    rideState.status = doneLabel;
    rideState.busy = false;
    await loadRideBuddy();
  } catch {
    rideState.busy = false;
    rideState.status = RIDE_LABELS.actionFailed;
    renderRideBuddy();
  }
}
async function messageRideBuddy(plan) {
  if (!rideState.userId || !plan.userId) return;
  rideState.busy = true; renderRideBuddy();
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(
      RPCS.recordBusRideBuddyMessage, { p_plan_id: plan.id });
    if (error || data?.ok === false) {
      throw error ?? new Error("no");
    }
    // Existing conversation pattern (people.js): insert the
    // sorted pair, fall back to the existing row.
    const ids = [rideState.userId, plan.userId].sort();
    let result = await supabase
      .from(TABLES.directConversations)
      .insert({ user_one: ids[0], user_two: ids[1] })
      .select("id").maybeSingle();
    if (result.error?.code === "23505") {
      result = await supabase
        .from(TABLES.directConversations)
        .select("id").eq("user_one", ids[0])
        .eq("user_two", ids[1]).maybeSingle();
    }
    if (result.error || !result.data) {
      throw result.error ?? new Error("no conversation");
    }
    location.href =
      `/people?c=${encodeURIComponent(result.data.id)}`;
  } catch {
    rideState.busy = false;
    rideState.status = RIDE_LABELS.messageFailed;
    renderRideBuddy();
  }
}
async function loadRideBuddy() {
  if (rideState.loading || !rideBuddyEnabled) return;
  rideState.loading = true;
  try {
    const { supabase } = await import("./supabase.js");
    const { data: session } = await supabase.auth.getSession();
    if (!session?.session?.user) {
      rideState.signedOut = true; rideState.loaded = true;
      rideState.loading = false; renderRideBuddy(); return;
    }
    rideState.signedOut = false;
    rideState.userId = session.session.user.id;
    const countView = !rideState.counted;
    const { data, error } = await supabase.rpc(
      RPCS.myBusRideBuddy, { p_count_view: countView });
    if (error) throw error;
    if (countView) rideState.counted = true;
    if (data?.enabled === false) {
      rideBuddyEnabled = false;
      rideState.loading = false; renderRideBuddy(); return;
    }
    rideState.plans = Array.isArray(data?.plans)
      ? data.plans : [];
    rideState.mine = Array.isArray(data?.mine)
      ? data.mine : [];
    rideState.loaded = true; rideState.failed = false;
    if (!rideBuddyChannel) {
      rideBuddyChannel = supabase
        .channel(CHANNELS.busRideBuddyLive)
        .on("postgres_changes",
          { event: "*", schema: "public",
            table: TABLES.busRideBuddyPlans },
          () => void loadRideBuddy())
        .subscribe();
    }
  } catch { rideState.failed = true; }
  rideState.loading = false;
  renderRideBuddy();
}
async function loadRideBuddySetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings).select("key,value")
      .in("key", [SITE_SETTING_KEYS.busRideBuddyEnabled,
        SITE_SETTING_KEYS.busRideBuddyDateFilterEnabled]);
    if (!error && Array.isArray(data)) for (const row of data) {
      if (row.key === SITE_SETTING_KEYS.busRideBuddyEnabled)
        rideBuddyEnabled = row.value !== "false";
      if (row.key
          === SITE_SETTING_KEYS.busRideBuddyDateFilterEnabled)
        rideDateFilterEnabled = row.value !== "false";
    }
  } catch (error) {
    console.warn("Bus ride buddy setting could not be loaded.",
      error);
  }
  renderRideBuddy();
  if (rideBuddyEnabled) void loadRideBuddy();
}

async function loadCommutePlannerSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings).select("key,value")
      .in("key", [SITE_SETTING_KEYS.busCommutePlannerEnabled,
        SITE_SETTING_KEYS.busCommuteCopyEnabled]);
    if (!error && Array.isArray(data)) for (const row of data) {
      if (row.key === SITE_SETTING_KEYS.busCommutePlannerEnabled)
        commutePlannerEnabled = row.value !== "false";
      if (row.key === SITE_SETTING_KEYS.busCommuteCopyEnabled)
        commuteCopyEnabled = row.value !== "false";
    }
  } catch (error) {
    console.warn("Bus weekly commute setting could not be loaded.", error);
  }
  renderCommutePlanner();
}
async function loadPlannerSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.busPlannerEnabled).maybeSingle();
    if (!error) plannerEnabled = data?.value !== "false";
  } catch (error) {
    console.warn("Bus trip planner setting could not be loaded.", error);
  }
  renderPlanner();
}
async function loadSavedTripsSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings).select("value")
      .eq("key", SITE_SETTING_KEYS.busSavedTripsEnabled).maybeSingle();
    if (!error) savedTripsEnabled = data?.value !== "false";
  } catch (error) {
    console.warn("Bus saved trips setting could not be loaded.", error);
  }
  renderPlanner();
  renderCommutePlanner();
}

// --- Live arrival board (BUS.arrivalBoard): next buses across
// your own favourite stops combined, soonest first, with a live
// countdown. Pure builder (unit-tested by extraction); heading
// buses show their start-stop departure time, honestly labelled.
function buildArrivalBoard(schedule, favourites, now) {
  const entries = [...(schedule.weekday || []), ...(schedule.weekend || [])];
  const seen = new Set(); const found = [];
  for (let offset = 0; offset < (BOARD.lookaheadDays ?? 7); offset += 1) {
    const day = new Date(now); day.setDate(day.getDate() + offset);
    entries.forEach((entry) => {
      const leaving = favourites.has(entry.from);
      const heading = favourites.has(entry.to);
      if ((!leaving && !heading) || !entry.days?.includes(day.getDay())) return;
      const [hours, minutes] = entry.time.split(":").map(Number);
      const departure = new Date(day); departure.setHours(hours, minutes, 0, 0);
      if (departure < now) return;
      const key = `${departure.getTime()}|${entry.from}|${entry.to}`;
      if (seen.has(key)) return;
      seen.add(key);
      found.push({ ...entry, departure, offset, heading: heading && !leaving });
    });
  }
  return found.sort((a, b) => a.departure - b.departure)
    .slice(0, BOARD.maxRows ?? 8);
}
function boardCountdown(departure, now) {
  const minutes = Math.floor((departure - now) / 60000);
  if (minutes < 1) return BOARD_LABELS.now ?? "";
  if (minutes < 60) return (BOARD_LABELS.inMinutes ?? "")
    .replace("{minutes}", minutes);
  const hours = Math.floor(minutes / 60); const rest = minutes % 60;
  return (rest ? BOARD_LABELS.inHours : BOARD_LABELS.inHoursOnly ?? "")
    .replace("{hours}", hours).replace("{minutes}", rest);
}
function renderArrivalBoard() {
  const anchor = shareButton?.closest(".bus-share-row");
  if (!anchor) return;
  let box = document.getElementById("busArrivalBoard");
  if (!arrivalBoardEnabled || !favouritesEnabled) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("section");
    box.id = "busArrivalBoard";
    box.className = "bus-planner";
    box.setAttribute("aria-live", "polite");
    anchor.after(box);
  }
  const favourites = loadFavourites();
  const now = new Date();
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "bus-planner-title"; title.textContent = BOARD_LABELS.title ?? "";
  const hint = document.createElement("p");
  hint.className = "bus-planner-hint"; hint.textContent = BOARD_LABELS.hint ?? "";
  box.append(title, hint);
  const line = (text) => {
    const el = document.createElement("p");
    el.className = "bus-planner-line"; el.textContent = text; box.append(el);
  };
  if (!favourites.size) { line(BOARD_LABELS.noFavourites ?? ""); return; }
  const rows = buildArrivalBoard(currentSchedule, favourites, now);
  if (!rows.length) { line(BOARD_LABELS.none ?? ""); return; }
  const texts = rows.map((row) => {
    const day = row.offset === 0 ? BOARD_LABELS.today
      : row.offset === 1 ? BOARD_LABELS.tomorrow
        : BUS.planner.dayNames[row.departure.getDay()];
    return (row.heading ? BOARD_LABELS.headingLine : BOARD_LABELS.leavingLine ?? "")
      .replace("{day}", day).replace("{time}", formatShareTime(row.time))
      .replaceAll("{from}", row.from).replaceAll("{to}", row.to)
      .replace("{countdown}", boardCountdown(row.departure, now));
  });
  texts.forEach(line);
  if (copyBoardEnabled) {
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "bus-planner-btn";
    copy.textContent = BOARD_COPY.label ?? "";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          [BOARD_COPY.heading, ...texts].join("\n"));
        copy.textContent = BOARD_COPY.copiedLabel;
        // Count only (never stops or times); on a real copy only.
        void import("./supabase.js")
          .then(({ supabase }) => supabase.rpc(RPCS.recordBusCopyArrivalBoard))
          .catch(() => {});
      } catch { copy.textContent = BOARD_COPY.failedLabel; }
      setTimeout(() => { copy.textContent = BOARD_COPY.label ?? ""; },
        BOARD_COPY.feedbackMs ?? 2500);
    });
    box.append(copy);
  }
  if (!boardViewRecorded) {
    boardViewRecorded = true;
    // Count only (no stops recorded); once per page load.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordBusArrivalBoardView))
      .catch(() => {});
  }
}
async function loadArrivalBoardSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings).select("key,value")
      .in("key", [SITE_SETTING_KEYS.busArrivalBoardEnabled,
        SITE_SETTING_KEYS.busCopyArrivalBoardEnabled]);
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (row.key === SITE_SETTING_KEYS.busArrivalBoardEnabled)
          arrivalBoardEnabled = row.value !== "false";
        if (row.key === SITE_SETTING_KEYS.busCopyArrivalBoardEnabled)
          copyBoardEnabled = row.value !== "false";
      }
    }
  } catch (error) {
    console.warn("Bus arrival board setting could not be loaded.", error);
  }
  renderArrivalBoard();
}

// --- Stop favourites (plain text stars, saved on this device) ---
// Routes touching a favourite stop come first in the schedule view;
// everything else keeps its schedule order.
const FAV = BUS_LIVE.favourites.labels;
function loadFavourites() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEYS.busStopFavourites) || "[]");
    return new Set(Array.isArray(saved)
      ? saved.filter((stop) => typeof stop === "string") : []);
  } catch { return new Set(); }
}
function scheduleStops() {
  const stops = [];
  [...(currentSchedule.weekday || []), ...(currentSchedule.weekend || [])]
    .forEach((entry) => [entry.from, entry.to].forEach((stop) => {
      if (stop && !stops.includes(stop)) stops.push(stop);
    }));
  return stops;
}
function applyFavourites() {
  const view = document.getElementById("routeScheduleView");
  const host = document.getElementById("fullBusSchedule");
  if (!view || !host) return;
  let bar = document.getElementById("busStopFavourites");
  if (!favouritesEnabled) { bar?.remove(); renderArrivalBoard(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "busStopFavourites";
    bar.className = "bus-favourites";
    host.insertBefore(bar, view);
  }
  const favourites = loadFavourites();
  const fill = (text, stop) => text.replaceAll("{stop}", stop);
  bar.replaceChildren();
  const title = document.createElement("span");
  title.className = "bus-favourites-title";
  title.textContent = FAV.title;
  bar.append(title);
  scheduleStops().forEach((stop) => {
    const active = favourites.has(stop);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `bus-favourite-stop${active ? " is-favourite" : ""}`;
    button.textContent = fill(active ? FAV.star : FAV.unstar, stop);
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label",
      fill(active ? FAV.unstarAction : FAV.starAction, stop));
    button.addEventListener("click", () => {
      const next = loadFavourites();
      const adding = !next.has(stop);
      if (adding) next.add(stop); else next.delete(stop);
      try {
        localStorage.setItem(STORAGE_KEYS.busStopFavourites,
          JSON.stringify([...next]));
      } catch { /* favourites just will not persist on this device */ }
      if (adding) {
        // Anonymous add count for Admin only; favourites themselves
        // stay on this device.
        void import("./supabase.js")
          .then(({ supabase }) => supabase.rpc(RPCS.recordBusStopFavourite))
          .catch(() => {});
      }
      applyFavourites();
    });
    bar.append(button);
  });
  const hint = document.createElement("span");
  hint.className = "bus-favourites-hint";
  hint.textContent = FAV.hint;
  bar.append(hint);
  // Favourite routes first (stable for the rest).
  const groups = [...view.querySelectorAll(".route-group")];
  const touchesFavourite = (group) => [...group
    .querySelectorAll(".route-group-place")]
    .some((place) => favourites.has(place.textContent.trim()));
  groups.filter(touchesFavourite)
    .concat(groups.filter((group) => !touchesFavourite(group)))
    .forEach((group) => view.append(group));
  renderArrivalBoard();
}
async function loadFavouritesSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", SITE_SETTING_KEYS.busStopFavouritesEnabled)
      .maybeSingle();
    if (!error) favouritesEnabled = data?.value !== "false";
  } catch (error) {
    console.warn("Bus stop favourites setting could not be loaded.", error);
  }
  applyFavourites();
}

function restoreCachedSchedule() {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (!isValidBusSchedule(saved)) return false;
    applySchedule(saved);
    return true;
  } catch (error) {
    console.warn("Saved offline bus schedule could not be restored.", error);
    return false;
  }
}

async function loadSavedSchedule() {
  const { supabase } = await import("./supabase.js");
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.busScheduleData)
    .maybeSingle();
  if (error) throw error;
  if (!data?.value) return;
  const schedule = JSON.parse(data.value);
  if (!isValidBusSchedule(schedule)) {
    throw new Error("Saved bus schedule has an invalid format.");
  }
  applySchedule(schedule);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(schedule));
  } catch (error) {
    console.warn("Live bus schedule could not be saved for offline viewing.", error);
  }
}

applySchedule(DEFAULT_BUS_SCHEDULE);
restoreCachedSchedule();
syncShareButton();
void loadShareSetting();
void loadPlannerSetting();
void loadSavedTripsSetting();
void loadCommutePlannerSetting();
void loadCommuteDiarySetting();
void loadRideBuddySetting();
void loadArrivalBoardSetting();
setInterval(renderArrivalBoard, BOARD.refreshMs ?? 30000);
setInterval(() => { if (rideState.loaded && !rideState.signedOut) void loadRideBuddy(); }, RIDE.refreshMs ?? 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && rideState.loaded
      && !rideState.signedOut) void loadRideBuddy();
});

// service-tables.js builds its views once from the tables, so give the
// live schedule a brief chance to arrive before it runs; the built-in
// or cached schedule is already rendered if it does not.
await Promise.race([
  loadSavedSchedule().catch((error) =>
    console.warn("Saved bus schedule could not be loaded; showing the built-in schedule.", error),
  ),
  new Promise((resolve) => setTimeout(resolve, TIMEOUTS.busScheduleWaitMs)),
]);
import("./service-tables.js?v=20261226-grouptripsearchgroupplanstatus725")
  .then(() => { void loadFavouritesSetting(); });
void watchTables([TABLES.siteSettings], async () => {
  await loadShareSetting();
  await loadPlannerSetting();
  await loadSavedTripsSetting();
  await loadCommutePlannerSetting();
  await loadCommuteDiarySetting();
  await loadRideBuddySetting();
  await loadArrivalBoardSetting();
  await loadSavedSchedule();
  await rebuildServiceViews();
  await loadFavouritesSetting();
});
