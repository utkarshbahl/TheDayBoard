import { DEFAULT_MESS_MENU, MESS_DAYS, isValidMessMenuData, renderMessMenuTable } from "./mess-menu-data.js";
import { rebuildServiceViews, watchTables } from "./live-updates.js";
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS, RPCS, MESS_MENU, MESS } from "./config.js";

const table = document.getElementById("messMenuSource");
const status = document.getElementById("messMenuStatus");
const CACHE_KEY = STORAGE_KEYS.messMenuCache;
const SHARE = MESS_MENU.share;
const shareButton = document.getElementById("messShareToday");
let hasSavedMenu = false;
let currentMenu = DEFAULT_MESS_MENU;
let shareEnabled = true;
const RATINGS = MESS.ratings;
let ratingsEnabled = true;
let ratingRows = []; // [{meal,dishKey,average,count,mine}]
let ratingUserId = null;
let ratingStatus = "";
const escapeHtml = (v) => String(v ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);
// Pure dish splitter (unit-tested by extraction): today's daily items,
// comma-split, limited marker stripped, duplicates removed.
function splitMessDishes(text) {
  const seen = new Set();
  return String(text || "").split(",")
    .map((d) => d.replace(/\(L\)/gi, "").trim())
    .filter((d) => d && !seen.has(d.toLowerCase()) && seen.add(d.toLowerCase()));
}
function renderDishRatings() {
  let box = document.getElementById("messDishRatings");
  if (!ratingsEnabled || !isValidMessMenuData(currentMenu)) { box?.remove(); return; }
  if (!box) {
    box = document.createElement("section");
    box.id = "messDishRatings";
    box.className = "mess-ratings";
    document.getElementById("messMenuToday")?.after(box);
    if (!box.isConnected) return;
  }
  const dayIndex = (new Date().getDay() + 6) % 7;
  const byKey = new Map(ratingRows.map((r) => [`${r.meal}|${r.dishKey}`, r]));
  box.innerHTML = `<h2>${RATINGS.title}</h2><p class="mess-ratings-hint">${RATINGS.hint}</p>${ratingStatus ? `<p class="mess-ratings-hint" role="status">${escapeHtml(ratingStatus)}</p>` : ""}` +
    currentMenu.meals.map((meal) => {
      const dishes = splitMessDishes(meal.dailyItems[dayIndex]);
      if (!dishes.length) return "";
      return `<h3>${escapeHtml(meal.name)}</h3>` + dishes.map((dish) => {
        const row = byKey.get(`${meal.name}|${dish.toLowerCase()}`);
        const avg = row ? RATINGS.averageLabel.replace("{average}", row.average).replace("{count}", row.count) : RATINGS.noRatingsLabel;
        const stars = ratingUserId ? Array.from({ length: RATINGS.maxStars }, (_, i) =>
          `<button type="button" class="mess-star${row?.mine && i < row.mine ? " is-mine" : ""}" data-mess-rate="${i + 1}" data-meal="${escapeHtml(meal.name)}" data-dish="${escapeHtml(dish)}" aria-label="Rate ${escapeHtml(dish)} ${i + 1} stars">${row?.mine && i < row.mine ? "\u2605" : "\u2606"}</button>`).join("") : "";
        return `<p class="mess-dish-row"><span class="mess-dish-name">${escapeHtml(dish)}</span><span class="mess-dish-avg">${escapeHtml(avg)}</span>${stars}${row?.mine ? `<span class="mess-dish-avg">${escapeHtml(RATINGS.yourLabel.replace("{stars}", row.mine))}</span>` : ""}</p>`;
      }).join("");
    }).join("");
}
async function loadDishRatings() {
  try {
    const { supabase } = await import("./supabase.js");
    const [{ data: session }, setting, rows] = await Promise.all([
      supabase.auth.getSession(),
      supabase.from(TABLES.siteSettings).select("value")
        .eq("key", SITE_SETTING_KEYS.messDishRatingsEnabled).maybeSingle(),
      supabase.rpc(RPCS.messDishRatingsToday),
    ]);
    ratingUserId = session?.session?.user?.id ?? null;
    if (!setting.error) ratingsEnabled = setting.data?.value !== "false";
    if (!rows.error && Array.isArray(rows.data)) ratingRows = rows.data;
  } catch { /* averages simply stay as last shown */ }
  renderDishRatings();
}
document.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-mess-rate]");
  if (!btn || !ratingsEnabled || !ratingUserId) return;
  btn.disabled = true;
  try {
    const { supabase } = await import("./supabase.js");
    const { data, error } = await supabase.rpc(RPCS.rateMessDish,
      { p_meal: btn.dataset.meal, p_dish: btn.dataset.dish, p_stars: Number(btn.dataset.messRate) });
    if (error) throw error;
    if (Array.isArray(data)) ratingRows = data;
    ratingStatus = "";
  } catch { ratingStatus = RATINGS.failedLabel; }
  renderDishRatings();
});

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
  renderDishRatings();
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
void loadDishRatings();
import("./service-tables.js?v=20261225-claimratings403");
loadSavedMessMenu().catch((error) => showLoadError("Saved mess menu request failed.", error));
void watchTables([TABLES.siteSettings], async () => {
  await loadShareSetting();
  await loadDishRatings();
  await loadSavedMessMenu();
  await rebuildServiceViews();
});
