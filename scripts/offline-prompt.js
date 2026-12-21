// Service-worker registration + offline-copy banner. Loaded directly
// (defer) on some pages and at idle from scripts/nav.js on the rest,
// so it must be idempotent: only the first copy runs.
if (!window.__dayboardOfflinePrompt) {
  window.__dayboardOfflinePrompt = true;

  const isOfflineCopy = new URL(location.href).searchParams.get("offline") === "1";

  if (isOfflineCopy) {
    const banner = document.createElement("p");
    banner.className = "offline-copy-banner";
    banner.textContent = "Saved offline copy. Live service updates and Google Maps need an internet connection.";
    document.body.prepend(banner);
  }

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    // Force-update: check for a new worker on load and (throttled) when
    // the tab returns to the foreground; reload once when it takes
    // control so users never stay stuck on a stale build.
    // Mirrors PUSH.swUpdateCheckMs / STORAGE_KEYS.swLastUpdateCheck in
    // scripts/config.js (classic script: cannot import it).
    const UPDATE_CHECK_MS = 5 * 60 * 1000;
    const UPDATE_CHECK_KEY = "thedayboard-sw-update-check-v1";
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload();
    });

    const register = () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((registration) => {
          const check = (force) => {
            const now = Date.now();
            try {
              const last = Number(localStorage.getItem(UPDATE_CHECK_KEY)) || 0;
              if (!force && now - last < UPDATE_CHECK_MS) return;
              localStorage.setItem(UPDATE_CHECK_KEY, String(now));
            } catch {}
            registration.update().catch(() => {});
          };
          check(true);
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") check(false);
          });
        })
        .catch((error) => console.error("Offline support could not be enabled.", error));
    };

    // Register after first load so worker install/precache does not
    // compete with the page's own CSS/JS; fall back if load hangs
    // (e.g. a slow map iframe). Push opt-in registers on demand via
    // scripts/push-notifications.js, so this delay cannot block it.
    if (document.readyState === "complete") register();
    else {
      let registered = false;
      const registerOnce = () => {
        if (registered) return;
        registered = true;
        register();
      };
      window.addEventListener("load", registerOnce, { once: true });
      window.setTimeout(registerOnce, 3000);
    }
  }
}
