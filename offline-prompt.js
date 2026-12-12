const isOfflineCopy = new URL(location.href).searchParams.get("offline") === "1";

if (isOfflineCopy) {
  const banner = document.createElement("p");
  banner.className = "offline-copy-banner";
  banner.textContent = "Saved offline copy. Live service updates and Google Maps need an internet connection.";
  document.body.prepend(banner);
}

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
    .catch((error) => console.error("Offline support could not be enabled.", error));
}
