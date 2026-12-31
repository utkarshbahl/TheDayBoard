"use client";

// Admin site customisation parity (legacy scripts/site-customisation.js
// + CUSTOMISATION_GROUPS in scripts/config.js): same DB keys
// (site_wallpaper_theme, site_customisation in site_settings), same
// localStorage cache keys, same html data-* attributes the CSS reads.
// Preview and live read the same database, so both must apply these.
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const CUSTOMISATION_GROUPS: Record<string, readonly string[]> = {
  accent: ["default", "blue", "sky", "mono"],
  glass: ["clear", "balanced", "solid"],
  glassstyle: ["default", "prism", "dome", "crystal", "frost"],
  blur: ["light", "default", "heavy"],
  borders: ["soft", "default", "strong"],
  contrast: ["soft", "default", "high"],
  glow: ["off", "default", "strong"],
  depth: ["on", "off"],
  wallpaperdim: ["none", "soft", "strong"],
  corners: ["less", "soft", "round"],
  buttons: ["pill", "rounded"],
  width: ["narrow", "default", "wide"],
  spacing: ["compact", "default", "comfy"],
  text: ["compact", "default", "large"],
  navcase: ["caps", "normal"],
  docklabels: ["show", "hide"],
};

export const DEFAULT_CUSTOMISATION: Record<string, string> = {
  accent: "default",
  glass: "balanced",
  glassstyle: "default",
  blur: "default",
  borders: "default",
  contrast: "default",
  glow: "default",
  depth: "on",
  wallpaperdim: "none",
  corners: "soft",
  buttons: "pill",
  width: "default",
  spacing: "default",
  text: "default",
  navcase: "caps",
  docklabels: "show",
};

export const WALLPAPER_THEMES = ["doodle", "plain", "sky", "sage", "blush"] as const;

// Legacy STORAGE_KEYS (scripts/config.js).
export const CUSTOMISATION_CACHE_KEY = "thedayboard-site-customisation-v1";
export const WALLPAPER_CACHE_KEY = "thedayboard-wallpaper-theme";

export function normalizeCustomisation(value: unknown): Record<string, string> {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  const source =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const result = { ...DEFAULT_CUSTOMISATION };
  for (const [group, options] of Object.entries(CUSTOMISATION_GROUPS)) {
    if (typeof source[group] === "string" && options.includes(source[group])) {
      result[group] = source[group];
    }
  }
  return result;
}

export function applyCustomisation(value: unknown): Record<string, string> {
  const customisation = normalizeCustomisation(value);
  const root = document.documentElement;
  for (const group of Object.keys(CUSTOMISATION_GROUPS)) {
    if (root.dataset[group] !== customisation[group]) root.dataset[group] = customisation[group];
  }
  try {
    localStorage.setItem(CUSTOMISATION_CACHE_KEY, JSON.stringify(customisation));
  } catch {
    /* cache best-effort */
  }
  return customisation;
}

export function applyWallpaperTheme(value: unknown): string {
  const theme =
    typeof value === "string" && (WALLPAPER_THEMES as readonly string[]).includes(value)
      ? value
      : "doodle";
  if (document.documentElement.dataset.wallpaper !== theme) {
    document.documentElement.dataset.wallpaper = theme;
  }
  try {
    localStorage.setItem(WALLPAPER_CACHE_KEY, theme);
  } catch {
    /* cache best-effort */
  }
  return theme;
}

/** Fetch Admin-set values from the same DB live uses and apply them.
 * On failure the cached pre-paint values stay (never flash defaults). */
export async function loadSiteCustomisation(): Promise<void> {
  const supabase = await getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from("site_settings")
    .select("key, value")
    .in("key", ["site_wallpaper_theme", "site_customisation", "default_theme", "theme_enabled"]);
  if (error) throw error;
  const settings = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  applyWallpaperTheme(settings.site_wallpaper_theme);
  applyCustomisation(settings.site_customisation);
  // Admin default theme / theme toggle (legacy brand.js): only when the
  // user has no saved choice of their own.
  try {
    const saved = localStorage.getItem("lnmiit-theme");
    if (settings.theme_enabled === "false") {
      document.documentElement.dataset.theme = "light";
    } else if (
      saved !== "light" &&
      saved !== "dusk" &&
      (settings.default_theme === "light" || settings.default_theme === "dusk")
    ) {
      document.documentElement.dataset.theme = settings.default_theme;
    }
  } catch {
    /* keep current theme */
  }
}
