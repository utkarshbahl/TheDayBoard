// Supabase site_settings access, mirroring legacy scripts/config.js
// (TABLES / SITE_SETTING_KEYS / RPCS / STORAGE_KEYS subsets this page
// group uses). Values are Admin-edited; toggles default ON unless the
// stored value is exactly "false" — the legacy rule everywhere.
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  SITE_SETTING_KEYS as CENTRAL_SITE_SETTING_KEYS,
  STORAGE_KEYS as CENTRAL_STORAGE_KEYS,
} from "./central-keys";
import { siteSettingRowSchema } from "./schemas";

export const TABLES = {
  siteSettings: "site_settings",
  laundryStatus: "laundry_status",
} as const;

export const SITE_SETTING_KEYS = CENTRAL_SITE_SETTING_KEYS;

export const RPCS = {
  recordLaundryShare: "record_laundry_share",
  recordMessMenuShare: "record_mess_menu_share",
  recordBusShare: "record_bus_share",
} as const;

// Legacy localStorage keys — central registry (./central-keys).
export const STORAGE_KEYS = CENTRAL_STORAGE_KEYS;

interface QueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

/** Minimal structural view of the Supabase browser client we rely on. */
export interface SupabaseLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string | number): { maybeSingle(): Promise<QueryResult<unknown>> };
    };
  };
  rpc(fn: string): Promise<QueryResult<unknown>>;
  auth: {
    getSession(): Promise<{
      data: { session: { access_token: string; user: { id: string } } | null };
      error: { message: string } | null;
    }>;
  };
}

export async function supabaseClient(): Promise<SupabaseLike | null> {
  try {
    return (await getSupabaseBrowserClient()) as unknown as SupabaseLike;
  } catch {
    return null;
  }
}

/** Raw site_settings value, or null when unset/unavailable. Throws on query error. */
export async function fetchSiteSetting(key: string): Promise<string | null> {
  const supabase = await supabaseClient();
  if (!supabase) throw new Error("Live settings are unavailable.");
  const { data, error } = await supabase
    .from(TABLES.siteSettings)
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return siteSettingRowSchema.parse(data).value;
}

/** Admin toggle: on unless explicitly stored as "false" (legacy rule). */
export async function fetchSettingFlag(key: string): Promise<boolean> {
  const value = await fetchSiteSetting(key);
  return value !== "false";
}

/** Count-only share recording (no personal data), fire-and-forget. */
export function recordShare(rpc: string): void {
  void supabaseClient()
    .then((supabase) => supabase?.rpc(rpc))
    .catch(() => {});
}

export function readCache<T>(key: string, parse: (raw: unknown) => T | null): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Offline cache is best-effort, as in legacy.
  }
}
