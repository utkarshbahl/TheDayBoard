const CACHE_NAME = "thedayboard-offline-v247";
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/people.html",
  "/messages.html",
  "/coding-leaderboard.html",
  "/games.html",
  "/listen.html",
  "/dates.html",
  OFFLINE_URL,
  "/styles/tokens.css",
  "/styles/styles.css",
  "/styles/material.css",
  "/styles/wallpaper.css",
  "/styles/home.css",
  "/styles/nav-rail.css",
  "/styles/people.css",
  "/styles/coding-leaderboard.css",
  "/styles/games.css",
  "/styles/listen.css",
  "/styles/dates.css",
  "/styles/onboarding.css",
  "/styles/offline-prompt.css",
  "/assets/thedayboard-logo.svg",
  "/assets/thedayboard-logo-dark.svg",
  "/assets/thedayboard-icon.svg",
  "/assets/thedayboard-logo-square.svg",
  "/api/app-icon?size=192",
  "/api/app-icon?size=512",
  "/api/app-icon?size=180",
  "/scripts/offline-prompt.js",
  "/scripts/nav.js",
  "/scripts/site-config.js",
  "/scripts/site-chrome.js",
  "/scripts/theme-bootstrap.js",
  "/scripts/site-shell.js",
  "/scripts/bus-data.js",
  "/scripts/bus-runtime.js",
  "/scripts/mess-menu-data.js",
  "/split.html",
  "/styles/split.css",
  "/scripts/split.js",
  "/scripts/live-updates.js",
  "/scripts/push-notifications.js",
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
  "/scripts/people.js",
  "/scripts/messages.js",
  "/scripts/coding-leaderboard.js",
  "/scripts/games.js",
  "/scripts/listen.js",
  "/scripts/dates.js",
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
        const cached = await cache.match(cacheKey)
          // Clean URLs (/listen?room=…) are precached as /listen.html.
          || (!url.pathname.endsWith(".html")
            ? await cache.match(new Request(`${url.origin}${url.pathname}.html`)) : null);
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

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch {}
  const title = String(payload.title || "TheDayBoard").slice(0, 80);
  const body = String(payload.body || "You have a new update.").slice(0, 200);
  const target = new URL(String(payload.url || "/"), self.registration.scope);
  if (target.origin !== self.location.origin) target.href = self.registration.scope;
  event.waitUntil((async () => {
    if (payload.type === "message") {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.some((client) => client.visibilityState === "visible" && client.focused)) return;
    }
    await self.registration.showNotification(title, {
      body,
      icon: new URL("/api/app-icon?size=192", self.location.origin).href,
      badge: new URL("/api/app-icon?size=192", self.location.origin).href,
      tag: String(payload.tag || `dayboard-${payload.type || "update"}`).slice(0, 100),
      data: { url: `${target.pathname}${target.search}${target.hash}` },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(String(event.notification.data?.url || "/"), self.registration.scope);
  if (target.origin !== self.location.origin) target.href = self.registration.scope;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appClients = clients.filter((client) => new URL(client.url).origin === self.location.origin);
    const existing = appClients.find((client) => client.focused) || appClients[0];
    if (existing) {
      const navigated = await existing.navigate(target.href);
      await (navigated || existing).focus();
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
