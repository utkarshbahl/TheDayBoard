const CACHE_NAME = "thedayboard-offline-v44";
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/admin.html",
  "/profile.html",
  "/study.html",
  "/speed-test.html",
  "/other.html",
  "/signin.html",
  OFFLINE_URL,
  "/laundry.html",
  "/mess-menu.html",
  "/bus-timings.html",
  "/campus-map.html",
  "/curriculum.html",
  "/styles.css",
  "/material.css",
  "/home.css",
  "/speed-test.css",
  "/other.css",
  "/community-chat.css",
  "/nav-rail.css",
  "/admin-console.css",
  "/profile.css",
  "/onboarding.css",
  "/study.css",
  "/offline-prompt.css",
  "/academic-view.css",
  "/assets/ethers-club-logo.png",
  "/assets/ethers-club-icon.png",
  "/assets/thedayboard-app-192.png",
  "/assets/thedayboard-app-512.png",
  "/nav.js",
  "/brand.js",
  "/ui-polish.js",
  "/section-visibility.js",
  "/supabase.js",
  "/admin-console.js",
  "/curriculum-admin.js",
  "/profile-utils.js",
  "/profile.js",
  "/onboarding-tour.js",
  "/study.js",
  "/home-study.js",
  "/command-palette.js",
  "/laundry-watcher.js",
  "/signin.js",
  "/home-search.js",
  "/home-dashboard.js",
  "/speed-test.js",
  "/community-chat.js",
  "/academic-view.js",
  "/curriculum.js",
  "/curriculum-compare.js",
  "/curriculum-data.js",
  "/curriculum-runtime.js",
  "/sgpa.js",
  "/cgpa.js",
  "/marks-calculator.js",
  "/marks-calculation.js",
  "/grade-tracker.js",
  "/upcoming-holidays.js",
  "/mess-menu-data.js",
  "/mess-menu-runtime.js",
  "/service-tables.js",
  "/script.js",
  "/traffic.js",
  "/offline-prompt.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS.map((path) =>
        new Request(new URL(path, self.location.origin), { cache: "reload" }),
      )))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("thedayboard-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/api/speed-test") return;

  const cacheKey = new Request(`${url.origin}${url.pathname}`);
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      if (url.searchParams.get("offline") === "1") {
        return await cache.match(cacheKey) || await cache.match(OFFLINE_URL);
      }
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(cacheKey, response.clone());
        return response;
      } catch (error) {
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
        const fallback = await cache.match(OFFLINE_URL);
        if (fallback) return fallback;
        throw error;
      }
    })());
    return;
  }

  const isImmutableAsset = url.pathname.startsWith("/assets/");
  if (isImmutableAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(cacheKey, response.clone());
        return response;
      } catch (error) {
        const fallback = await cache.match(OFFLINE_URL);
        if (fallback) return fallback;
        throw error;
      }
    })());
    return;
  }

  // Network-first for JS/CSS/JSON so updates arrive immediately while keeping offline support.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(cacheKey, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      const fallback = await cache.match(OFFLINE_URL);
      if (fallback) return fallback;
      throw error;
    }
  })());
});
