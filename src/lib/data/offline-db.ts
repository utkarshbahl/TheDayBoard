"use client";

/**
 * Dexie offline store — the ONE owner for saved Mess menu + Bus
 * schedule copies (replacing the old localStorage caches, which are
 * migrated once then deleted). TanStack Query still owns live
 * fetching/refresh; Serwist still owns page/asset caching. Only
 * public menu/schedule data lives here — never login, session or
 * personal data — and sign-out clears the whole database.
 * Dexie itself is dynamic-imported so it never weighs first load.
 */
import { STORAGE_KEYS } from "./central-keys";

export type OfflineKind = "mess-menu" | "bus-schedule";

export interface OfflineRecord<T = unknown> {
  kind: OfflineKind;
  data: T;
  savedAt: number;
}

const LEGACY_KEYS: Record<OfflineKind, string> = {
  "mess-menu": STORAGE_KEYS.messMenuCache,
  "bus-schedule": STORAGE_KEYS.busScheduleCache,
};

type DexieDb = {
  table(name: string): {
    get(key: string): Promise<OfflineRecord | undefined>;
    put(record: OfflineRecord): Promise<unknown>;
    clear(): Promise<void>;
  };
  delete(): Promise<void>;
};

let dbPromise: Promise<DexieDb | null> | null = null;

async function db(): Promise<DexieDb | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return null;
  dbPromise ??= (async () => {
    try {
      const { default: Dexie } = await import("dexie");
      const instance = new Dexie("thedayboard-offline") as unknown as DexieDb & {
        version(n: number): { stores(schema: Record<string, string>): void };
      };
      instance.version(1).stores({ records: "kind" });
      return instance;
    } catch {
      return null;
    }
  })();
  return dbPromise;
}

/** Save the latest public copy (fire-and-forget, best-effort). */
export function saveOfflineCopy(kind: OfflineKind, data: unknown): void {
  void (async () => {
    const instance = await db();
    if (!instance) return;
    try {
      await instance.table("records").put({ kind, data, savedAt: Date.now() });
      // Dexie is the owner now: drop the weaker localStorage copy.
      localStorage.removeItem(LEGACY_KEYS[kind]);
    } catch {
      // Offline saving is best-effort; live data already painted.
    }
  })();
}

/**
 * Read the saved copy, migrating a legacy localStorage copy into
 * Dexie on first read. Returns null when nothing is saved.
 */
export async function readOfflineCopy<T>(
  kind: OfflineKind,
  parse: (raw: unknown) => T | null,
): Promise<OfflineRecord<T> | null> {
  const instance = await db();
  if (instance) {
    try {
      const record = await instance.table("records").get(kind);
      const parsed = record ? parse(record.data) : null;
      if (record && parsed) return { kind, data: parsed, savedAt: record.savedAt };
    } catch {
      // Fall through to the legacy copy.
    }
  }
  try {
    const raw = localStorage.getItem(LEGACY_KEYS[kind]);
    if (!raw) return null;
    const parsed = parse(JSON.parse(raw));
    if (!parsed) return null;
    saveOfflineCopy(kind, parsed);
    return { kind, data: parsed, savedAt: 0 };
  } catch {
    return null;
  }
}

/** Sign-out: wipe every offline copy + the offline club note. */
export async function clearOfflineData(): Promise<void> {
  try {
    localStorage.removeItem(STORAGE_KEYS.messMenuCache);
    localStorage.removeItem(STORAGE_KEYS.busScheduleCache);
    // Offline club notes are stored per club: "<base>:<club name>".
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORAGE_KEYS.clubOfflineNote)) localStorage.removeItem(key);
    }
  } catch {
    // Best-effort.
  }
  const instance = await db();
  if (!instance) return;
  try {
    await instance.table("records").clear();
  } catch {
    // Best-effort; sign-out must never block on cache clearing.
  }
}
