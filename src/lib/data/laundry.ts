// Laundry token: pure formatting/status/share logic (ported from
// legacy scripts/script.js, scripts/laundry-watcher.js,
// scripts/home-dashboard.js, config LAUNDRY_SHARE / PUSH) and the live
// fetch. Legacy public source is the server proxy
// /api/firebase-data?app=laundry (Firebase keys never reach the
// browser), polled every 15s. Firebase is the only source, exactly
// like legacy: if it does not answer the status is unavailable —
// never silently swapped for the Supabase staff-desk counter.

import { API_ROUTES } from "@/lib/config/routes";
import { type LaundryStatus, laundryStatusSchema } from "./schemas";
import { STORAGE_KEYS } from "./settings";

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
  const response = await fetch(`${API_ROUTES.firebaseData}?app=laundry`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Live laundry status is unavailable.");
  const parsed = laundryStatusSchema.parse(await response.json());
  return { ...parsed, source: "firebase" };
}

/** Live ready-through token. Throws when no source answers. */
export async function fetchLaundryStatus(): Promise<LaundryStatus> {
  return fetchFromProxy();
}

// --- QR + busy history (device-observed only; never invented) ---
export const LAUNDRY_HISTORY_KEY = "thedayboard-laundry-history-v1";
export interface LaundrySample {
  at: number;
  readyThrough: number;
}
export function laundryQrValue(url: string, myToken: number | null): string {
  return myToken === null ? url : `${url}?token=${myToken}`;
}
/** Append a sample only when the counter moved; cap keeps storage bounded. */
export function appendLaundrySample(
  samples: LaundrySample[],
  sample: LaundrySample,
  cap = 500,
): LaundrySample[] {
  if (!isValidToken(sample.readyThrough) || !Number.isFinite(sample.at)) return samples;
  const last = samples[samples.length - 1];
  if (last && last.readyThrough === sample.readyThrough) return samples;
  return [...samples, sample].slice(-cap);
}
export function parseLaundrySamples(raw: unknown): LaundrySample[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is LaundrySample =>
      !!s &&
      typeof s === "object" &&
      Number.isFinite((s as LaundrySample).at) &&
      isValidToken((s as LaundrySample).readyThrough),
  );
}
export interface BusyHour {
  hour: number;
  tokens: number;
  observations: number;
}
/** Tokens cleared per IST hour from observed counter increases only. */
export function busyByHour(samples: LaundrySample[]): BusyHour[] {
  const byHour = new Map<number, BusyHour>();
  const sorted = [...samples].sort((a, b) => a.at - b.at);
  for (let i = 1; i < sorted.length; i += 1) {
    const delta = sorted[i].readyThrough - sorted[i - 1].readyThrough;
    if (delta <= 0) continue;
    const hour =
      Number(
        new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(
          sorted[i].at,
        ),
      ) % 24;
    const row = byHour.get(hour) ?? { hour, tokens: 0, observations: 0 };
    row.tokens += delta;
    row.observations += 1;
    byHour.set(hour, row);
  }
  return [...byHour.values()].sort((a, b) => a.hour - b.hour);
}
export function readLaundrySamples(): LaundrySample[] {
  try {
    return parseLaundrySamples(JSON.parse(localStorage.getItem(LAUNDRY_HISTORY_KEY) || "[]"));
  } catch {
    return [];
  }
}
export function recordLaundrySample(readyThrough: number, at = Date.now()): LaundrySample[] {
  const next = appendLaundrySample(readLaundrySamples(), { at, readyThrough });
  try {
    localStorage.setItem(LAUNDRY_HISTORY_KEY, JSON.stringify(next));
  } catch {}
  return next;
}
