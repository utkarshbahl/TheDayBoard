const CACHE_NAME = "thedayboard-shell-v16";
const APP_SHELL = [
  "/",
  "/index.html",
  "/chatbot.html",
  "/chatbot.css?v=1",
  "/chatbot.js?v=2",
  "/eateries.html",
  "/eateries.css?v=1",
  "/home.css?v=2",
  "/laundry.html",
  "/curriculum.html",
  "/placements.html",
  "/mess-menu.html",
  "/bus-timings.html",
  "/campus-map.html",
  "/surveys.html",
  "/clubs.html",
  "/about.html",
  "/styles.css?v=20261023",
  "/nav-rail.css?v=1",
  "/nav.js?v=20261102",
  "/brand.js?v=20261021",
  "/curriculum.js",
  "/academic-view.css?v=20261127",
  "/academic-view.js?v=20261127",
  "/curriculum-data.js",
  "/marks-calculator.js?v=1",
  "/marks-calculation.js",
  "/placements.js?v=1",
  "/placements.css?v=1",
  "/sgpa.js",
  "/service-tables.js",
  "/section-visibility.js?v=20261016",
  "/traffic.js",
  "/surveys.js?v=3",
  "/surveys.css?v=2",
  "/surveys-extra.css?v=2",
  "/clubs.js?v=1",
  "/clubs.css?v=1",
  "/manifest.webmanifest",
  "/assets/ethers-club-icon.png",
  "/assets/ethers-club-logo.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  if (new URL(event.request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match("/index.html"))),
  );
});
