// Customisation set in Admin -> Customisation. Choices apply to
// everyone. Background is one flat colour everywhere.
import { CUSTOMISATION_GROUPS, DEFAULT_CUSTOMISATION, SITE_SETTING_KEYS, STORAGE_KEYS, TABLES } from "./config.js";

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
  return { customisation: applyCustomisation(settings[SITE_SETTING_KEYS.customisation]) };
}

// Fetch the Admin-set values and apply them. On any failure the
// pre-paint cached values stay, so the site never flashes defaults.
export async function loadSiteCustomisation(supabase) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("key, value")
    .in("key", [SITE_SETTING_KEYS.customisation]);
  if (error) {
    console.error("Site customisation could not be loaded.", error);
    return null;
  }
  const settings = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  return applySiteCustomisation(settings);
}
