const CACHE_NAME = "thedayboard-offline-v54";
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/people.html",
  "/messages.html",
  OFFLINE_URL,
  "/styles/styles.css",
  "/styles/material.css",
  "/styles/home.css",
  "/styles/community-chat.css",
  "/styles/nav-rail.css",
  "/styles/people.css",
  "/styles/onboarding.css",
  "/styles/offline-prompt.css",
  "/assets/ethers-club-logo.png",
  "/assets/ethers-club-icon.png",
  "/assets/thedayboard-app-192.png",
  "/assets/thedayboard-app-512.png",
  "/scripts/offline-prompt.js",
  "/scripts/nav.js",
  "/scripts/brand.js",
  "/scripts/ui-polish.js",
  "/scripts/section-visibility.js",
  "/scripts/site-sections.js",
  "/scripts/supabase.js",
  "/scripts/profile-utils.js",
  "/scripts/command-palette.js",
  "/scripts/onboarding-tour.js",
  "/scripts/home-dashboard.js",
  "/scripts/home-search.js",
  "/scripts/community-chat.js",
  "/scripts/people.js",
  "/scripts/messages.js",
  "/scripts/traffic.js",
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
