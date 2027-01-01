// Service-worker registration + offline-copy banner. Loaded directly
// (defer) on some pages and at idle from scripts/nav.js on the rest,
// so it must be idempotent: only the first copy runs.
if (!window.__dayboardOfflinePrompt) {
  window.__dayboardOfflinePrompt = true;

  const isOfflineCopy = new URL(location.href).searchParams.get("offline") === "1";

  // Mess/bus open offline from saved data: small label, live toggling.
  if (["/mess-menu", "/bus-timings"].includes(location.pathname)) {
    const label = document.createElement("p");
    label.className = "offline-copy-banner";
    label.textContent = "Offline · saved data";
    const sync = () => { label.hidden = navigator.onLine && !isOfflineCopy; };
    document.body.prepend(label); sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
  } else if (isOfflineCopy) {
    const banner = document.createElement("p");
    banner.className = "offline-copy-banner";
    banner.textContent = "Saved offline copy. Live service updates and Google Maps need an internet connection.";
    document.body.prepend(banner);
  }

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    // Update check on load and when the tab returns to the
    // foreground, behind one shared throttle so navigations and
    // foreground returns together check at most once per window.
    // Mirrors LIVE.swUpdateCheckMs / STORAGE_KEYS.swLastUpdateCheck in
    // scripts/config.js (classic script: cannot import it).
    const UPDATE_CHECK_MS = 5 * 60 * 1000;
    const UPDATE_CHECK_KEY = "thedayboard-sw-update-check-v1";
    // Reload once when a NEW worker takes control so the page never
    // sits on the old version. Guards: only if this page already had
    // a controller (not first install), once per tab session, and
    // deferred while a call/Jam playback/composing is in progress
    // (retried on the central LIVE.swReloadRetryMs mirror below).
    const RELOAD_RETRY_MS = 30 * 1000;
    const RELOAD_GUARD_KEY = "thedayboard-sw-reloaded-v1";
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadPending = false;
    const busy = () => {
      const call = document.querySelector(".call-overlay");
      if (call && !call.hidden && call.offsetParent !== null) return true;
      if (document.querySelector(".jam-bar")) return true;
      if (location.pathname === "/listen" && document.querySelector("iframe")) return true;
      const el = document.activeElement;
      return Boolean(el && (el.tagName === "TEXTAREA" || el.isContentEditable ||
        (el.tagName === "INPUT" && el.value)));
    };
    const reloadWhenSafe = () => {
      if (!reloadPending) return;
      try {
        if (sessionStorage.getItem(RELOAD_GUARD_KEY)) return;
      } catch {}
      if (busy() || document.visibilityState !== "visible") {
        window.setTimeout(reloadWhenSafe, RELOAD_RETRY_MS);
        return;
      }
      try { sessionStorage.setItem(RELOAD_GUARD_KEY, "1"); } catch {}
      location.reload();
    };
    if (hadController) {
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        reloadPending = true;
        reloadWhenSafe();
      });
    }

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
          window.addEventListener("focus", () => check(false));
          window.setInterval(() => {
            if (document.visibilityState === "visible") check(false);
          }, UPDATE_CHECK_MS);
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
