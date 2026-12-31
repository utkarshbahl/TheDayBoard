"use client";

/**
 * Sign-out / account change: ask the service worker to drop cached
 * pages + images so the next user on this device never sees the
 * previous shell/state. Best-effort; never blocks sign-out.
 */
export async function purgePersonalCaches(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    registration?.active?.postMessage({ type: "PURGE_PERSONAL_CACHES" });
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("thedayboard-pages-") || key.startsWith("thedayboard-images-"))
          .map((key) => caches.delete(key)),
      );
    }
  } catch {
    /* cache purge is best-effort */
  }
}
