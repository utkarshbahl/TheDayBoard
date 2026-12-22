import { DEFAULT_MESS_MENU, isValidMessMenuData, renderMessMenuTable } from "./mess-menu-data.js";
import { rebuildServiceViews, watchTables } from "./live-updates.js";
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS } from "./config.js";

const table = document.getElementById("messMenuSource");
const status = document.getElementById("messMenuStatus");
const CACHE_KEY = STORAGE_KEYS.messMenuCache;
let hasSavedMenu = false;

function applySavedMenu(menu) {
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
import("./service-tables.js?v=20261222-officialdelete357");
loadSavedMessMenu().catch((error) => showLoadError("Saved mess menu request failed.", error));
void watchTables([TABLES.siteSettings], async () => {
  await loadSavedMessMenu();
  await rebuildServiceViews();
});
