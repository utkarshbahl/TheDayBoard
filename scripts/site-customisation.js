// Customisation set in Admin -> Customisation. The wallpaper there is
// the site default: a person's own Profile choice overrides it for
// them only. The other choices apply to everyone. Last known values
// are cached locally so site-shell.js can paint before first paint.
import {
  CUSTOMISATION_GROUPS,
  DEFAULT_CUSTOMISATION,
  DEFAULT_WALLPAPER_THEME,
  SITE_SETTING_KEYS,
  STORAGE_KEYS,
  TABLES,
  WALLPAPER_THEMES,
} from "./config.js";

export function normalizeWallpaperTheme(value) {
  return WALLPAPER_THEMES.some((theme) => theme.id === value) ? value : DEFAULT_WALLPAPER_THEME;
}

export function normalizePersonalWallpaperTheme(value) {
  return WALLPAPER_THEMES.some((theme) => theme.id === value) ? value : null;
}

function cachedWallpaper(key) {
  try { return normalizePersonalWallpaperTheme(localStorage.getItem(key)); } catch { return null; }
}

export function cachedSiteWallpaperTheme() {
  return cachedWallpaper(STORAGE_KEYS.wallpaper) ?? DEFAULT_WALLPAPER_THEME;
}

export function cachedPersonalWallpaperTheme() {
  return cachedWallpaper(STORAGE_KEYS.wallpaperPersonal);
}

function paintWallpaper() {
  const next = cachedPersonalWallpaperTheme() ?? cachedSiteWallpaperTheme();
  // No-op writes still churn style recalc mid-loader; only write changes.
  if (document.documentElement.dataset.wallpaper !== next)
    document.documentElement.dataset.wallpaper = next;
}

// Admin default: stored for everyone; a personal override still wins
// on this device.
export function applySiteWallpaperTheme(value) {
  const theme = normalizeWallpaperTheme(value);
  try { localStorage.setItem(STORAGE_KEYS.wallpaper, theme); } catch {}
  paintWallpaper();
  return theme;
}

// Personal override: null clears it and falls back to the Admin default.
export function applyPersonalWallpaperTheme(value) {
  const theme = normalizePersonalWallpaperTheme(value);
  try {
    if (theme) localStorage.setItem(STORAGE_KEYS.wallpaperPersonal, theme);
    else localStorage.removeItem(STORAGE_KEYS.wallpaperPersonal);
  } catch {}
  paintWallpaper();
  return theme;
}

export function normalizeCustomisation(value) {
  let parsed = value;
  if (typeof parsed === "string") { try { parsed = JSON.parse(parsed); } catch { parsed = null; } }
  const source = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  const result = { ...DEFAULT_CUSTOMISATION };
  for (const group of CUSTOMISATION_GROUPS) {
    if (group.options.some((option) => option.id === source[group.id])) result[group.id] = source[group.id];
  }
  return result;
}

export function applyCustomisation(value) {
  const customisation = normalizeCustomisation(value);
  const root = document.documentElement;
  for (const group of CUSTOMISATION_GROUPS)
    if (root.dataset[group.id] !== customisation[group.id])
      root.dataset[group.id] = customisation[group.id];
  try { localStorage.setItem(STORAGE_KEYS.customisation, JSON.stringify(customisation)); } catch {}
  return customisation;
}

export function applySiteCustomisation(settings = {}) {
  return {
    wallpaperTheme: applySiteWallpaperTheme(settings[SITE_SETTING_KEYS.wallpaperTheme]),
    customisation: applyCustomisation(settings[SITE_SETTING_KEYS.customisation]),
  };
}

// Fetch the Admin-set values and apply them. On any failure the
// pre-paint cached values stay, so the site never flashes defaults.
export async function loadSiteCustomisation(supabase) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("key, value")
    .in("key", [SITE_SETTING_KEYS.wallpaperTheme, SITE_SETTING_KEYS.customisation]);
  if (error) {
    console.error("Site customisation could not be loaded.", error);
    return null;
  }
  const settings = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  return applySiteCustomisation(settings);
}
