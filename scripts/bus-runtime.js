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
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS, TIMEOUTS, RPCS, BUS_SHARE, BUS_LEAVE_BY } from "./config.js";
import { istParts, nextBuses } from "./home-time.js";

const weekdayTable = document.getElementById("weekdayScheduleSource");
const weekendTable = document.getElementById("weekendScheduleSource");
const CACHE_KEY = STORAGE_KEYS.busScheduleCache;

let currentSchedule = DEFAULT_BUS_SCHEDULE;
let shareEnabled = true;
const shareButton = document.getElementById("busShareNext");

function applySchedule(schedule) {
  currentSchedule = schedule;
  renderBusTables(weekdayTable, weekendTable, schedule);
  if (typeof renderLeaveBy === "function") renderLeaveBy();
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
  lines.push(BUS_SHARE.footer.replace("{url}", url));
  return lines.join("\n");
}

function syncShareButton() {
  if (!shareButton) return;
  shareButton.textContent = BUS_SHARE.buttonLabel;
  shareButton.hidden = !shareEnabled;
}

async function loadShareSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", SITE_SETTING_KEYS.busShareEnabled)
      .maybeSingle();
    if (!error) shareEnabled = data?.value !== "false";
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
      try { localStorage.setItem(STORAGE_KEYS.busScheduleCacheAt, String(Date.now())); } catch {}
  } catch (error) {
    console.warn("Live bus schedule could not be saved for offline viewing.", error);
  }
}


// Leave-by: next campus bus minus the walk buffer saved on this device.
let leaveByEnabled = true;
const leaveByEl = document.createElement("section");
leaveByEl.className = "next-bus bus-leave-by";
leaveByEl.setAttribute("aria-label", "Leave by");
function walkBuffer() {
  const saved = Number(localStorage.getItem(STORAGE_KEYS.busWalkBuffer));
  return BUS_LEAVE_BY.bufferOptions.includes(saved) ? saved : BUS_LEAVE_BY.defaultBuffer;
}
function renderLeaveBy() {
  const grid = document.querySelector(".next-bus-grid");
  if (!grid) return;
  if (!leaveByEnabled) { leaveByEl.remove(); return; }
  const [next] = nextBuses(currentSchedule, istParts(), 1);
  if (!next) { leaveByEl.remove(); return; }
  const buffer = walkBuffer();
  const leaveIn = next.waitMinutes - buffer;
  const leaveMinute = ((next.dayOffset * 1440 + Number(next.time.slice(0,2))*60 + Number(next.time.slice(3,5)) - buffer) % 1440 + 1440) % 1440;
  const lh = Math.floor(leaveMinute/60), lm = leaveMinute % 60;
  const leaveTime = `${lh % 12 || 12}:${String(lm).padStart(2,"0")} ${lh >= 12 ? "PM" : "AM"}`;
  const detail = (next.dayOffset ? BUS_LEAVE_BY.tomorrowDetail : BUS_LEAVE_BY.detail)
    .replace("{bus}", formatShareTime(next.time)).replace("{to}", next.to).replace("{buffer}", String(buffer));
  leaveByEl.innerHTML = `<p class="next-bus-kicker">${BUS_LEAVE_BY.bufferLabel.toUpperCase()}</p><h2>${leaveIn <= 0 && !next.dayOffset ? BUS_LEAVE_BY.leaveNow : BUS_LEAVE_BY.title.replace("{time}", leaveTime)}</h2><p class="next-bus-detail">${detail}</p><div class="bus-leave-by-options" role="group" aria-label="${BUS_LEAVE_BY.bufferLabel}">${BUS_LEAVE_BY.bufferOptions.map((m)=>`<button type="button" class="bus-leave-by-option" data-buffer="${m}" aria-pressed="${m===buffer}">${BUS_LEAVE_BY.bufferOptionLabel.replace("{minutes}", String(m))}</button>`).join("")}</div>`;
  leaveByEl.querySelectorAll("[data-buffer]").forEach((b)=>b.addEventListener("click",()=>{ try{localStorage.setItem(STORAGE_KEYS.busWalkBuffer,b.dataset.buffer);}catch{} renderLeaveBy(); }));
  if (!leaveByEl.isConnected) grid.after(leaveByEl);
}
async function loadLeaveBySetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.busLeaveByEnabled).maybeSingle();
    if (!error) leaveByEnabled = data?.value !== "false";
  } catch {}
  renderLeaveBy();
}
applySchedule(DEFAULT_BUS_SCHEDULE);
renderLeaveBy();
void loadLeaveBySetting();
setInterval(renderLeaveBy, BUS_LEAVE_BY.refreshMs);
restoreCachedSchedule();
syncShareButton();
void loadShareSetting();

// service-tables.js builds its views once from the tables, so give the
// live schedule a brief chance to arrive before it runs; the built-in
// or cached schedule is already rendered if it does not.
await Promise.race([
  loadSavedSchedule().catch((error) =>
    console.warn("Saved bus schedule could not be loaded; showing the built-in schedule.", error),
  ),
  new Promise((resolve) => setTimeout(resolve, TIMEOUTS.busScheduleWaitMs)),
]);
import("./service-tables.js?v=20261231-fix1025");
void watchTables([TABLES.siteSettings], async () => {
  await loadShareSetting();
  await loadLeaveBySetting();
  await loadSavedSchedule();
  await rebuildServiceViews();
});
