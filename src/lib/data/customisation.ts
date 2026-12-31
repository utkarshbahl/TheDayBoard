"use client";

// Admin site customisation — the ONE canonical registry (legacy
// CUSTOMISATION_GROUPS / WALLPAPER_THEMES / DEFAULT_CUSTOMISATION in
// scripts/config.js + scripts/site-customisation.js). Admin panels
// import/re-export from here; the shell loader applies the same
// values. Same DB keys (site_wallpaper_theme, site_customisation),
// same legacy cache keys, same html data-* attributes CSS reads.
// The wallpaper is the site wallpaper for everyone; there is no
// personal override (removed, do not reintroduce).
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "./central-keys";

export const CUSTOMISATION_CACHE_KEY = STORAGE_KEYS.customisation;
export const WALLPAPER_CACHE_KEY = STORAGE_KEYS.wallpaper;

export const WALLPAPER_THEMES = [
  { id: "doodle", label: "Doodle" },
  { id: "plain", label: "Plain" },
  { id: "sky", label: "Sky" },
  { id: "sage", label: "Blue" },
  { id: "blush", label: "Ink" },
] as const;
export const DEFAULT_WALLPAPER_THEME = "doodle";

export interface CustomisationGroup {
  id: string;
  section: string;
  label: string;
  hint: string;
  options: readonly { id: string; label: string }[];
}

export const CUSTOMISATION_GROUPS: readonly CustomisationGroup[] = [
  {
    id: "accent",
    section: "Colour & surface",
    label: "Accent",
    hint: "Links and active tabs.",
    options: [
      { id: "default", label: "Default" },
      { id: "blue", label: "Blue" },
      { id: "sky", label: "Sky" },
      { id: "mono", label: "Mono" },
    ],
  },
  {
    id: "glass",
    section: "Colour & surface",
    label: "Glass",
    hint: "How see-through every card and nav bar is.",
    options: [
      { id: "clear", label: "Clear" },
      { id: "balanced", label: "Balanced" },
      { id: "solid", label: "Solid" },
    ],
  },
  {
    id: "glassstyle",
    section: "Colour & surface",
    label: "Glass style",
    hint: "Liquid glass look on every card and nav bar.",
    options: [
      { id: "default", label: "Default" },
      { id: "prism", label: "Prism Warp" },
      { id: "dome", label: "Deep Dome" },
      { id: "crystal", label: "Clear Crystal" },
      { id: "frost", label: "Frost Veil" },
    ],
  },
  {
    id: "blur",
    section: "Colour & surface",
    label: "Blur",
    hint: "Frosting strength behind glass. Light is faster on phones.",
    options: [
      { id: "light", label: "Light" },
      { id: "default", label: "Default" },
      { id: "heavy", label: "Heavy" },
    ],
  },
  {
    id: "borders",
    section: "Colour & surface",
    label: "Borders",
    hint: "Edge strength on cards, inputs and tables.",
    options: [
      { id: "soft", label: "Soft" },
      { id: "default", label: "Default" },
      { id: "strong", label: "Strong" },
    ],
  },
  {
    id: "contrast",
    section: "Colour & surface",
    label: "Text contrast",
    hint: "How strong secondary text reads.",
    options: [
      { id: "soft", label: "Soft" },
      { id: "default", label: "Default" },
      { id: "high", label: "High" },
    ],
  },
  {
    id: "glow",
    section: "Colour & surface",
    label: "Border glow",
    hint: "The soft halo and lit edge around glass surfaces.",
    options: [
      { id: "off", label: "Off" },
      { id: "default", label: "Default" },
      { id: "strong", label: "Strong" },
    ],
  },
  {
    id: "depth",
    section: "Colour & surface",
    label: "3D depth",
    hint: "Layered depth on cards, controls, navigation and popups everywhere.",
    options: [
      { id: "on", label: "On" },
      { id: "off", label: "Off" },
    ],
  },
  {
    id: "wallpaperdim",
    section: "Colour & surface",
    label: "Wallpaper dim",
    hint: "Calms the wallpaper behind everything.",
    options: [
      { id: "none", label: "None" },
      { id: "soft", label: "Soft" },
      { id: "strong", label: "Strong" },
    ],
  },
  {
    id: "corners",
    section: "Shape & layout",
    label: "Corners",
    hint: "Roundness of cards, buttons and bubbles.",
    options: [
      { id: "less", label: "Less round" },
      { id: "soft", label: "Soft" },
      { id: "round", label: "Extra round" },
    ],
  },
  {
    id: "buttons",
    section: "Shape & layout",
    label: "Buttons & pills",
    hint: "Full pill shape, or gentler rounded ends.",
    options: [
      { id: "pill", label: "Pill" },
      { id: "rounded", label: "Rounded" },
    ],
  },
  {
    id: "width",
    section: "Shape & layout",
    label: "Content width",
    hint: "How wide pages stretch on big screens.",
    options: [
      { id: "narrow", label: "Narrow" },
      { id: "default", label: "Default" },
      { id: "wide", label: "Wide" },
    ],
  },
  {
    id: "spacing",
    section: "Shape & layout",
    label: "Spacing",
    hint: "Every gap, margin and padding on the site, together.",
    options: [
      { id: "compact", label: "Compact" },
      { id: "default", label: "Default" },
      { id: "comfy", label: "Comfy" },
    ],
  },
  {
    id: "text",
    section: "Shape & layout",
    label: "Text size",
    hint: "Bigger or smaller words across the site.",
    options: [
      { id: "compact", label: "Compact" },
      { id: "default", label: "Default" },
      { id: "large", label: "Large" },
    ],
  },
  {
    id: "navcase",
    section: "Navigation",
    label: "Top tabs",
    hint: "Capital letters or normal case in the top bar.",
    options: [
      { id: "caps", label: "ALL CAPS" },
      { id: "normal", label: "Normal" },
    ],
  },
  {
    id: "docklabels",
    section: "Navigation",
    label: "Dock labels",
    hint: "Words under the bottom dock icons on phones.",
    options: [
      { id: "show", label: "Show" },
      { id: "hide", label: "Icons only" },
    ],
  },
];

export type SiteCustomisation = Record<string, string>;

export const DEFAULT_CUSTOMISATION: SiteCustomisation = {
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

/** Option ids per group, derived from the labelled registry above. */
export const CUSTOMISATION_OPTIONS: Record<string, readonly string[]> = Object.fromEntries(
  CUSTOMISATION_GROUPS.map((group) => [group.id, group.options.map((option) => option.id)]),
);

export const WALLPAPER_THEME_IDS: readonly string[] = WALLPAPER_THEMES.map((theme) => theme.id);

export function normalizeCustomisation(value: unknown): SiteCustomisation {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  const source =
    parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  const result: SiteCustomisation = { ...DEFAULT_CUSTOMISATION };
  for (const group of CUSTOMISATION_GROUPS) {
    const option = source[group.id];
    if (typeof option === "string" && group.options.some((o) => o.id === option)) {
      result[group.id] = option;
    }
  }
  return result;
}

export function normalizeWallpaperTheme(value: unknown): string {
  return WALLPAPER_THEMES.some((theme) => theme.id === value) ? (value as string) : DEFAULT_WALLPAPER_THEME;
}

export function applyCustomisation(value: unknown): SiteCustomisation {
  const customisation = normalizeCustomisation(value);
  const root = document.documentElement;
  for (const group of CUSTOMISATION_GROUPS) {
    if (root.dataset[group.id] !== customisation[group.id]) {
      root.dataset[group.id] = customisation[group.id];
    }
  }
  try {
    localStorage.setItem(CUSTOMISATION_CACHE_KEY, JSON.stringify(customisation));
  } catch {
    /* cache best-effort */
  }
  return customisation;
}

export function applyWallpaperTheme(value: unknown): string {
  const theme = normalizeWallpaperTheme(value);
  if (document.documentElement.dataset.wallpaper !== theme) {
    document.documentElement.dataset.wallpaper = theme;
  }
  try {
    localStorage.setItem(WALLPAPER_CACHE_KEY, theme);
    // Mirror to the Next no-flash alias until the root layout reads
    // the canonical legacy key (see central-keys).
    localStorage.setItem(STORAGE_KEYS.wallpaperAlias, theme);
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
    .in("key", [
      SITE_SETTING_KEYS.wallpaperTheme,
      SITE_SETTING_KEYS.customisation,
      SITE_SETTING_KEYS.defaultTheme,
      SITE_SETTING_KEYS.themeEnabled,
    ]);
  if (error) throw error;
  const settings = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  applyWallpaperTheme(settings[SITE_SETTING_KEYS.wallpaperTheme]);
  applyCustomisation(settings[SITE_SETTING_KEYS.customisation]);
  // Admin default theme / theme toggle (legacy brand.js): only when
  // the user has no saved choice of their own.
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    // Legacy brand.js: publish theme_enabled so the toggle hides and
    // the no-flash script can lock light on the next paint.
    const themeEnabled = settings[SITE_SETTING_KEYS.themeEnabled] !== "false";
    document.documentElement.dataset.themeEnabled = String(themeEnabled);
    try {
      localStorage.setItem(STORAGE_KEYS.themeEnabled, String(themeEnabled));
    } catch {
      /* cache best-effort */
    }
    if (!themeEnabled) {
      document.documentElement.dataset.theme = "light";
    } else if (
      saved !== "light" &&
      saved !== "dusk" &&
      (settings[SITE_SETTING_KEYS.defaultTheme] === "light" ||
        settings[SITE_SETTING_KEYS.defaultTheme] === "dusk")
    ) {
      document.documentElement.dataset.theme = settings[SITE_SETTING_KEYS.defaultTheme];
    }
  } catch {
    /* keep current theme */
  }
}
