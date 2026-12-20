const isOfflineCopy = new URL(location.href).searchParams.get("offline") === "1";

if (isOfflineCopy) {
  const banner = document.createElement("p");
  banner.className = "offline-copy-banner";
  banner.textContent = "Saved offline copy. Live service updates and Google Maps need an internet connection.";
  document.body.prepend(banner);
}

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  // Force-update: check for a new worker on load and whenever the tab
  // returns to the foreground; reload once when it takes control so
  // users never stay stuck on a stale build.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
    .then((registration) => {
      const check = () => registration.update().catch(() => {});
      check();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") check();
      });
    })
    .catch((error) => console.error("Offline support could not be enabled.", error));
}
