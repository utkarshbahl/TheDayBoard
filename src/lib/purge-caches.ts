"use client";

import { PWA } from "@/lib/config/pwa";

/**
 * Sign-out / account change: ask the service worker to drop cached
 * pages + images so the next user on this device never sees the
 * previous shell/state. Best-effort; never blocks sign-out.
 * Cache names come from the central PWA config the worker uses.
 */
export async function purgePersonalCaches(): Promise<void> {
  // Dexie offline copies + offline club note go too (sign-out).
  await import("@/lib/data/offline-db").then(({ clearOfflineData }) => clearOfflineData()).catch(() => {});
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    registration?.active?.postMessage({ type: PWA.messages.purgePersonalCaches });
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => PWA.personalCachePrefixes.some((prefix) => key.startsWith(prefix)))
          .map((key) => caches.delete(key)),
      );
    }
  } catch {
    /* cache purge is best-effort */
  }
}
