// Central data layer — common Supabase patterns live here so table
// names and query shapes are defined once. Migrate callers gradually;
// each wrapper is a drop-in for the query it replaces.
import { TABLES } from "./config.js";

// All site_settings as { key: value }. Returns { data, error } shape
// compatible with the raw query result callers already handle.
export async function getAllSettings(supabase) {
  const { data, error } = await supabase.from(TABLES.siteSettings).select("key, value");
  return {
    values: Object.fromEntries((data ?? []).map((row) => [row.key, row.value])),
    data, error,
  };
}

// Selected site_settings keys as { key: value }.
export async function getSettings(supabase, keys) {
  const { data, error } = await supabase
    .from(TABLES.siteSettings).select("key, value").in("key", keys);
  return {
    values: Object.fromEntries((data ?? []).map((row) => [row.key, row.value])),
    data, error,
  };
}

// Single setting value (or null).
export async function getSetting(supabase, key) {
  const { data, error } = await supabase
    .from(TABLES.siteSettings).select("value").eq("key", key).maybeSingle();
  return { value: data?.value ?? null, data, error };
}

// Upsert setting pairs [{key, value}].
export async function saveSettings(supabase, pairs) {
  return supabase.from(TABLES.siteSettings).upsert(pairs, { onConflict: "key" });
}

// Section visibility rows.
export async function getSectionVisibility(supabase) {
  return supabase.from(TABLES.sectionVisibility).select("section_key, is_public");
}
