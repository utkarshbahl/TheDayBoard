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
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS, TIMEOUTS } from "./config.js";

const weekdayTable = document.getElementById("weekdayScheduleSource");
const weekendTable = document.getElementById("weekendScheduleSource");
const CACHE_KEY = STORAGE_KEYS.busScheduleCache;

function applySchedule(schedule) {
  renderBusTables(weekdayTable, weekendTable, schedule);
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

// service-tables.js builds its views once from the tables, so give the
// live schedule a brief chance to arrive before it runs; the built-in
// or cached schedule is already rendered if it does not.
await Promise.race([
  loadSavedSchedule().catch((error) =>
    console.warn("Saved bus schedule could not be loaded; showing the built-in schedule.", error),
  ),
  new Promise((resolve) => setTimeout(resolve, TIMEOUTS.busScheduleWaitMs)),
]);
import("./service-tables.js?v=20261222-officialdelete357");
void watchTables([TABLES.siteSettings], async () => {
  await loadSavedSchedule();
  await rebuildServiceViews();
});
