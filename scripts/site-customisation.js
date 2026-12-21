// Sitewide customisation set in Admin -> Customisation. The same
// wallpaper + choices apply to everyone (signed in or out); the last
// known values are cached locally so site-shell.js can paint them
// before first paint on the next visit.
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

export function applyWallpaperTheme(value) {
  const theme = normalizeWallpaperTheme(value);
  document.documentElement.dataset.wallpaper = theme;
  try { localStorage.setItem(STORAGE_KEYS.wallpaper, theme); } catch {}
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
  for (const group of CUSTOMISATION_GROUPS) root.dataset[group.id] = customisation[group.id];
  try { localStorage.setItem(STORAGE_KEYS.customisation, JSON.stringify(customisation)); } catch {}
  return customisation;
}

export function applySiteCustomisation(settings = {}) {
  return {
    wallpaperTheme: applyWallpaperTheme(settings[SITE_SETTING_KEYS.wallpaperTheme]),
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
