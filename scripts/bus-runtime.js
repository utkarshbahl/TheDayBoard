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
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS, TIMEOUTS, RPCS, BUS_SHARE, BUS_LIVE } from "./config.js";

const weekdayTable = document.getElementById("weekdayScheduleSource");
const weekendTable = document.getElementById("weekendScheduleSource");
const CACHE_KEY = STORAGE_KEYS.busScheduleCache;

let currentSchedule = DEFAULT_BUS_SCHEDULE;
let shareEnabled = true;
let favouritesEnabled = true;
const shareButton = document.getElementById("busShareNext");

function applySchedule(schedule) {
  currentSchedule = schedule;
  renderBusTables(weekdayTable, weekendTable, schedule);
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
  if (!favouritesEnabled) { bar?.remove(); return; }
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

// service-tables.js builds its views once from the tables, so give the
// live schedule a brief chance to arrive before it runs; the built-in
// or cached schedule is already rendered if it does not.
await Promise.race([
  loadSavedSchedule().catch((error) =>
    console.warn("Saved bus schedule could not be loaded; showing the built-in schedule.", error),
  ),
  new Promise((resolve) => setTimeout(resolve, TIMEOUTS.busScheduleWaitMs)),
]);
import("./service-tables.js?v=20261225-teamchallengesmutedurations407")
  .then(() => { void loadFavouritesSetting(); });
void watchTables([TABLES.siteSettings], async () => {
  await loadShareSetting();
  await loadSavedSchedule();
  await rebuildServiceViews();
  await loadFavouritesSetting();
});
