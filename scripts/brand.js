import { SITE_CONFIG } from "./site-config.js";
import { TABLES, STORAGE_KEYS, SITE_SETTING_KEYS } from "./config.js";
import { getAllSettings } from "./data.js";
import { watchTables } from "./live-updates.js";

const FALLBACK_NAME = SITE_CONFIG.name;
const ANNOUNCEMENT_DISMISS_KEY = STORAGE_KEYS.announcementDismissed;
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

const showAnnouncement = ({ announcement_text, announcement_visible, announcement_important, announcement_link, announcement_expires } = {}) => {
  document.querySelectorAll(".site-announcement").forEach((banner) => banner.remove());
  const text = String(announcement_text || "").trim();
  if (!text || announcement_visible !== "true") return;
  const expiresAt = announcement_expires ? new Date(announcement_expires).getTime() : null;
  if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt <= Date.now()) return;
  const link = String(announcement_link || "").trim();
  const safeLink = /^(https:\/\/|\/(?!\/)|[a-z0-9-]+(?:[?#].*)?$)/i.test(link) ? link : "";
  const dismissId = JSON.stringify([text, announcement_important === "true", safeLink, announcement_expires || ""]);
  try {
    if (sessionStorage.getItem(ANNOUNCEMENT_DISMISS_KEY) === dismissId) return;
  } catch (error) {
    console.error("Announcement preference could not be read.", error);
  }
  const banner = document.createElement("aside");
  banner.className = `site-announcement${announcement_important === "true" ? " is-important" : ""}`;
  banner.setAttribute("role", "status");
  const safeText = text.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
  banner.innerHTML = `<p><strong>${announcement_important === "true" ? "Important update" : "Campus update"}</strong>${safeText}${safeLink ? ` <a href="${safeLink.replace(/"/g, "&quot;")}">Open details</a>` : ""}</p><button type="button" aria-label="Dismiss announcement">&times;</button>`;
  banner.querySelector("button").addEventListener("click", () => {
    try { sessionStorage.setItem(ANNOUNCEMENT_DISMISS_KEY, dismissId); } catch (error) { console.error("Announcement preference could not be saved.", error); }
    banner.remove();
  });
  document.querySelector("main")?.prepend(banner);
};

const pageNoticeMap = {
  "/laundry": SITE_SETTING_KEYS.laundryNotice,
  "/bus-timings": SITE_SETTING_KEYS.busNotice,
  "/placements": SITE_SETTING_KEYS.placementsNotice,
};

const showPageNotice = (settings = {}) => {
  document.querySelectorAll(".site-page-notice").forEach((node) => node.remove());
  const normalizedPath = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
  const settingKey = pageNoticeMap[normalizedPath];
  if (!settingKey) return;
  const text = String(settings[settingKey] || "").trim();
  if (!text) return;
  const notice = document.createElement("aside");
  notice.className = "site-announcement site-page-notice";
  notice.setAttribute("role", "status");
  const safeText = text.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
  notice.innerHTML = `<p><strong>Service notice</strong>${safeText}</p>`;
  document.querySelector("main")?.prepend(notice);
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

const applyLegalVisibility = (settings = {}) => {
  const visible = settings[SITE_SETTING_KEYS.privacyTermsVisible] !== "false";
  document.querySelectorAll("[data-legal-link]").forEach((link) => { link.hidden = !visible; });
  if (!visible && /^\/(privacy|terms)(?:\.html)?\/?$/i.test(location.pathname)) location.replace("/");
};

const applySiteSettings = (settings) => {
  applySiteIdentity(settings);
  applyLegalVisibility(settings);
  if (!document.body.classList.contains("admin-page")) {
    showAnnouncement(settings);
    showPageNotice(settings);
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
