"use client";

// PWA update + offline-copy banner (legacy scripts/offline-prompt.js).
// Serwist registers /sw.js; this adds the legacy behaviour around it:
// throttled update checks (load, foreground return, interval) and a
// reload once a NEW worker takes control — deferred while Jam is
// playing, on /listen, or while the user is composing, so an update
// never interrupts playback or loses typed text. Plus the saved-copy
// banner on offline pages.
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ROUTES } from "@/lib/config/routes";
import { UI_CONSTANTS } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { useJamPlayerStore } from "@/lib/store/jam-player";

const RELOAD_GUARD_KEY = STORAGE_KEYS.swReloadGuard;

function busy(): boolean {
  if (useJamPlayerStore.getState().room) return true;
  if (window.location.pathname === ROUTES.listen && document.querySelector("iframe")) return true;
  const el = document.activeElement;
  return Boolean(
    el &&
      (el.tagName === "TEXTAREA" ||
        (el as HTMLElement).isContentEditable ||
        (el.tagName === "INPUT" && (el as HTMLInputElement).value)),
  );
}

export function PwaUpdates() {
  const pathname = usePathname() ?? "/";
  const [offlineCopy, setOfflineCopy] = useState(false);
  const [online, setOnline] = useState(true);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the route-change trigger for ?offline=1
  useEffect(() => {
    setOfflineCopy(new URLSearchParams(window.location.search).get("offline") === "1");
    setOnline(navigator.onLine);
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, [pathname]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(window.location.protocol)) return;
    let cancelled = false;
    let reloadPending = false;
    let retryTimer: number | null = null;

    const reloadWhenSafe = () => {
      if (!reloadPending || cancelled) return;
      try {
        const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY)) || 0;
        if (Date.now() - last < UI_CONSTANTS.pwaReloadGuardMs) return;
      } catch {
        /* guard is best-effort */
      }
      if (busy() || document.visibilityState !== "visible") {
        retryTimer = window.setTimeout(reloadWhenSafe, UI_CONSTANTS.pwaReloadRetryMs);
        return;
      }
      try {
        sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
      } catch {
        /* guard is best-effort */
      }
      window.location.reload();
    };

    // Only reload when a new worker replaces an existing controller,
    // never on first install.
    const hadController = Boolean(navigator.serviceWorker.controller);
    const onControllerChange = () => {
      if (!hadController) return;
      reloadPending = true;
      reloadWhenSafe();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    let interval: number | null = null;
    const onVisible = () => {
      if (document.visibilityState === "visible") void check(true);
    };
    const check = async (force: boolean) => {
      try {
        const last = Number(localStorage.getItem(STORAGE_KEYS.swLastUpdateCheck)) || 0;
        if (!force && Date.now() - last < UI_CONSTANTS.pwaUpdateCheckMs) return;
        localStorage.setItem(STORAGE_KEYS.swLastUpdateCheck, String(Date.now()));
      } catch {
        /* throttle is best-effort */
      }
      const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
      await registration?.update().catch(() => {});
    };
    void check(true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void check(true);
    }, UI_CONSTANTS.pwaUpdateCheckMs);

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      if (interval !== null) window.clearInterval(interval);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, []);

  const savedPage = pathname === ROUTES.mess || pathname === ROUTES.bus;
  const showBanner = savedPage ? !online || offlineCopy : offlineCopy;
  if (!showBanner) return null;
  return (
    <p
      role="status"
      className="sticky top-0 z-[var(--z-top)] m-0 bg-cobalt-text px-[var(--space-3xl)] py-[var(--space-md)] text-center text-[length:var(--type-meta)] leading-[var(--leading-body-lg)] font-bold text-cobalt-bg"
    >
      {savedPage
        ? "Offline · saved data"
        : "Saved offline copy. Live service updates need an internet connection."}
    </p>
  );
}
