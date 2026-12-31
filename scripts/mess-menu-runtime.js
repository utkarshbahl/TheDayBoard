import { DEFAULT_MESS_MENU, MESS_DAYS, isValidMessMenuData, renderMessMenuTable } from "./mess-menu-data.js";
import { rebuildServiceViews, watchTables } from "./live-updates.js";
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS, RPCS, MESS_MENU } from "./config.js";

const table = document.getElementById("messMenuSource");
const status = document.getElementById("messMenuStatus");
const CACHE_KEY = STORAGE_KEYS.messMenuCache;
const SHARE = MESS_MENU.share;
const shareButton = document.getElementById("messShareToday");
let hasSavedMenu = false;
let currentMenu = DEFAULT_MESS_MENU;
let shareEnabled = true;

function formatShareTime(value) {
  const [hours, minutes] = value.split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

// Pure text builder (unit-tested by extraction): today's meals with
// timings and the full-menu link. Everyday/staples are excluded.
function buildMessShareText(menu, dayIndex, dayName, dateLabel, url) {
  const period = dayIndex >= 5 ? "weekend" : "weekday";
  const lines = [SHARE.heading.replace("{day}", dayName).replace("{date}", dateLabel), ""];
  menu.meals.forEach((meal) => {
    const timing = menu.timings[period].find((item) => item.name === meal.name);
    const time = timing
      ? `${formatShareTime(timing.start)}\u2013${formatShareTime(timing.end)}`
      : "";
    lines.push(SHARE.mealHeading.replace("{meal}", meal.name).replace("{time}", time));
    lines.push(SHARE.mealItems.replace("{items}", meal.dailyItems[dayIndex] || ""), "");
  });
  lines.push(SHARE.footer.replace("{url}", url));
  return lines.join("\n");
}

function syncShareButton() {
  if (!shareButton) return;
  shareButton.textContent = SHARE.buttonLabel;
  shareButton.hidden = !shareEnabled;
}

async function loadShareSetting() {
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", SITE_SETTING_KEYS.messMenuShareEnabled)
      .maybeSingle();
    if (!error) shareEnabled = data?.value !== "false";
  } catch (error) {
    console.warn("Mess menu share setting could not be loaded.", error);
  }
  syncShareButton();
}

shareButton?.addEventListener("click", async () => {
  if (!shareEnabled || !isValidMessMenuData(currentMenu)) return;
  const now = new Date();
  const dayIndex = (now.getDay() + 6) % 7;
  const dayName = MESS_DAYS[dayIndex];
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "long", year: "numeric",
  }).format(now);
  const url = `${window.location.origin}${SHARE.path}`;
  const text = buildMessShareText(currentMenu, dayIndex, dayName, dateLabel, url);
  const showFeedback = (label) => {
    shareButton.textContent = label;
    setTimeout(syncShareButton, SHARE.feedbackMs);
  };
  const recordShare = () => {
    // Count only (no personal data); fire-and-forget on a real share/copy.
    void import("./supabase.js")
      .then(({ supabase }) => supabase.rpc(RPCS.recordMessMenuShare))
      .catch(() => {});
  };
  try {
    if (navigator.share) {
      await navigator.share({ title: SHARE.title.replace("{day}", dayName), text });
      showFeedback(SHARE.sharedLabel);
    } else {
      await navigator.clipboard.writeText(text);
      showFeedback(SHARE.copiedLabel);
    }
    recordShare();
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error?.name !== "AbortError") showFeedback(SHARE.failedLabel);
  }
});

function applySavedMenu(menu) {
  currentMenu = menu;
  renderMessMenuTable(table, menu);
  hasSavedMenu = true;
  document.dispatchEvent(new Event("mess-menu-updated"));
}

function showLoadError(message, error) {
  console.error(message, error);
  if (status) status.textContent = hasSavedMenu
    ? "Showing the last saved menu; live updates could not be loaded."
    : "Showing the built-in menu because saved mess settings could not be loaded.";
}

function restoreCachedMenu() {
  if (!table) return;
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (!isValidMessMenuData(saved)) return;
    applySavedMenu(saved);
  } catch (error) {
    console.warn("Saved offline mess menu could not be restored.", error);
  }
}

async function loadSavedMessMenu() {
  if (!table) return;
  const { supabase } = await import("./supabase.js");
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", SITE_SETTING_KEYS.messMenuData)
    .maybeSingle();
  if (error) {
    showLoadError("Saved mess menu could not be loaded.", error);
    return;
  }
  if (!data) {
    if (status) status.textContent = hasSavedMenu
      ? "Showing the last saved menu; live updates are not initialized."
      : "Run the mess menu migration to enable saved menu updates.";
    return;
  }
  if (!data.value) return;
  try {
    const menu = JSON.parse(data.value);
    if (!isValidMessMenuData(menu)) throw new Error("Saved mess menu has an invalid format.");
    applySavedMenu(menu);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(menu));
      try { localStorage.setItem(STORAGE_KEYS.messMenuCacheAt, String(Date.now())); } catch {}
    } catch (error) {
      console.warn("Live mess menu could not be saved for offline viewing.", error);
    }
  } catch (error) {
    showLoadError("Saved mess menu could not be applied.", error);
  }
}

// The table in mess-menu.html is an empty shell now; render the built-in
// menu first, then let cached/Supabase data replace it. service-tables.js
// builds the today/next-meal views from the table, so it loads after the
// first render and re-renders on "mess-menu-updated".
if (table) renderMessMenuTable(table, DEFAULT_MESS_MENU);
restoreCachedMenu();
syncShareButton();
void loadShareSetting();
import("./service-tables.js?v=20261231-fix1031");
loadSavedMessMenu().catch((error) => showLoadError("Saved mess menu request failed.", error));
void watchTables([TABLES.siteSettings], async () => {
  await loadShareSetting();
  await loadSavedMessMenu();
  await rebuildServiceViews();
});
