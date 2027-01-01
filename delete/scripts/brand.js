import { SITE_CONFIG } from "./site-config.js";
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS } from "./config.js";
import { getAllSettings } from "./data.js";
import { watchTables } from "./live-updates.js";

const FALLBACK_NAME = SITE_CONFIG.name;
const SITE_SETTINGS_CACHE_KEY = STORAGE_KEYS.siteSettingsCache;

const applyText = (selector, value, fallback) => {
  if (!value || value === fallback) return;
  document.querySelectorAll(selector).forEach((element) => {
    element.textContent = value;
  });
};

export const applySiteIdentity = ({ site_name, site_credit } = {}) => {
  applyText("[data-site-name]", site_name, FALLBACK_NAME);
  applyText("[data-site-credit]", site_credit, SITE_CONFIG.credit);
  document.querySelectorAll(".brand-mark").forEach((image) => {
    image.alt = site_name || FALLBACK_NAME;
  });
};

const applyDefaultTheme = (settings = {}) => {
  if (settings[SITE_SETTING_KEYS.themeEnabled] === "false") return;
  const defaultTheme = settings[SITE_SETTING_KEYS.defaultTheme];
  if (defaultTheme !== "dusk" && defaultTheme !== "light") return;
  try {
    if (localStorage.getItem(STORAGE_KEYS.theme)) return;
  } catch {
    return;
  }
  const dusk = defaultTheme === "dusk";
  if (document.documentElement.dataset.theme === defaultTheme) return;
  document.documentElement.dataset.theme = dusk ? "dusk" : "light";
  document.querySelectorAll(".theme-toggle").forEach((toggle) => {
    toggle.setAttribute("aria-pressed", String(dusk));
    const label = toggle.querySelector("[data-theme-toggle-label]");
    if (label) label.textContent = dusk ? "Dark" : "Light";
  });
};

const applySiteSettings = (settings) => {
  applySiteIdentity(settings);
  if (!document.body.classList.contains("admin-page")) {
    applyDefaultTheme(settings);
  }
};

const applyCachedSiteSettings = () => {
  try {
    const settings = JSON.parse(localStorage.getItem(SITE_SETTINGS_CACHE_KEY) || "null");
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return;
    applySiteSettings(settings);
  } catch (error) {
    console.warn("Saved site settings could not be read.", error);
  }
};

export async function loadSiteIdentity() {
  let supabase;
  try {
    ({ supabase } = await import("./supabase.js"));
  } catch (error) {
    console.error("Supabase client could not be loaded for site settings.", error);
    return;
  }
  const { data, error } = await getAllSettings(supabase);
  if (error) {
    console.warn(
      "Site identity could not be loaded, showing the default name.",
      error.message,
    );
    return;
  }
  const identity = Object.fromEntries(
    (data ?? []).map((row) => [row.key, row.value]),
  );
  applySiteSettings(identity);
  try {
    localStorage.setItem(SITE_SETTINGS_CACHE_KEY, JSON.stringify(identity));
  } catch (storageError) {
    console.warn("Site settings could not be cached.", storageError);
  }
}

applyCachedSiteSettings();
void loadSiteIdentity().catch((error) => console.error("Site identity could not be loaded.", error));
void watchTables([TABLES.siteSettings], () =>
  loadSiteIdentity().catch((error) => console.error("Site identity could not be reloaded.", error)),
);
