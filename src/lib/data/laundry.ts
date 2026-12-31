// Laundry token: pure formatting/status/share logic (ported from
// legacy scripts/script.js, scripts/laundry-watcher.js,
// scripts/home-dashboard.js, config LAUNDRY_SHARE / PUSH) and the live
// fetch. Legacy public source is the server proxy
// /api/firebase-data?app=laundry (Firebase keys never reach the
// browser), polled every 15s. Supabase laundry_status is the staff
// desk / push counter; it is only a fallback here if the proxy fails,
// and the source is reported so the UI can stay honest.
import { type LaundryStatus, laundryStatusSchema } from "./schemas";
import { STORAGE_KEYS, supabaseClient, TABLES } from "./settings";

export const MAX_LAUNDRY_TOKEN = 999999;
export const LAUNDRY_POLL_MS = 15_000;

/** Legacy token formatting: zero-padded to 3 ("007", "142", "1000"). */
export function formatToken(token: number): string {
  return String(token).padStart(3, "0");
}

export function isValidToken(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_LAUNDRY_TOKEN;
}

export type MyTokenStatus =
  | { state: "unset" }
  | { state: "waiting"; myToken: number }
  | { state: "ready"; myToken: number; readyThrough: number }
  | { state: "away"; myToken: number; readyThrough: number; away: number; progress: number };

/** Watcher state for a saved slip token against the live counter. */
export function myTokenStatus(myToken: number | null, readyThrough: number | null): MyTokenStatus {
  if (myToken === null || !isValidToken(myToken)) return { state: "unset" };
  if (readyThrough === null) return { state: "waiting", myToken };
  if (readyThrough >= myToken) return { state: "ready", myToken, readyThrough };
  return {
    state: "away",
    myToken,
    readyThrough,
    away: myToken - readyThrough,
    progress: myToken === 0 ? 100 : Math.min(100, Math.round((readyThrough / myToken) * 100)),
  };
}

/**
 * Share text (legacy buildLaundryShareText): ready-token heading,
 * blank line, live-status link. Only called with a real numeric
 * token, never a loading placeholder.
 */
export function buildLaundryShareText(token: number, url: string): string {
  return [`Laundry is ready up to token #${formatToken(token)}`, "", `Check live: ${url}`].join("\n");
}

export function readMyToken(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.laundryToken);
    if (raw === null || raw.trim() === "") return null;
    const value = Number(raw);
    return isValidToken(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeMyToken(token: number | null): void {
  try {
    if (token === null) localStorage.removeItem(STORAGE_KEYS.laundryToken);
    else localStorage.setItem(STORAGE_KEYS.laundryToken, String(token));
  } catch {
    // Best-effort, as in legacy.
  }
}

async function fetchFromProxy(): Promise<LaundryStatus> {
  const response = await fetch("/api/firebase-data?app=laundry", {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Live laundry status is unavailable.");
  const parsed = laundryStatusSchema.parse(await response.json());
  return { ...parsed, source: "firebase" };
}

async function fetchFromSupabase(): Promise<LaundryStatus> {
  const supabase = await supabaseClient();
  if (!supabase) throw new Error("Live laundry status is unavailable.");
  const { data, error } = await supabase
    .from(TABLES.laundryStatus)
    .select("ready_token, updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) throw new Error("Live laundry status is unavailable.");
  const row = data as { ready_token?: unknown; updated_at?: unknown };
  const readyThrough = Number(row.ready_token);
  if (!Number.isInteger(readyThrough) || readyThrough < 0) {
    throw new Error("Laundry status is unavailable or invalid.");
  }
  return {
    readyThrough,
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
    source: "supabase",
  };
}

/** Live ready-through token. Throws when no source answers. */
export async function fetchLaundryStatus(): Promise<LaundryStatus> {
  try {
    return await fetchFromProxy();
  } catch (proxyError) {
    try {
      return await fetchFromSupabase();
    } catch {
      throw proxyError;
    }
  }
}
