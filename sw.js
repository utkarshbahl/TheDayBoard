const CACHE_NAME = "thedayboard-offline-v318";
const OFFLINE_URL = "/offline";
// Core shell only: precaching every page/feature (~780KB) competed with the
// first page load. Other pages/assets are runtime-cached on first visit
// (stale-while-revalidate below), so repeat visits stay instant.
// Entries must carry the exact ?v= the pages/shell request: the fetch
// handler keys the cache by pathname + ?v=, so unversioned entries
// never matched a real request and were pure install-time waste.
// When bumping a ?v= in site-shell.js/index.html/nav.js, update the
// matching entry here in the same commit.
const PRECACHE_URLS = [
  "/",
  OFFLINE_URL,
  "/styles/tokens.css?v=20261221-generic318",
  "/styles/styles.css?v=20261221-generic318",
  "/styles/material.css?v=20261221-generic318",
  "/styles/home.css?v=20261221-generic318",
  "/styles/nav-rail.css?v=20261221-generic318",
  "/styles/offline-prompt.css?v=20261221-generic318",
  "/assets/thedayboard-logo.svg?v=20261219-bold-sans",
  "/assets/thedayboard-logo-square.svg?v=20261219-bold-sans",
  "/scripts/offline-prompt.js?v=20261221-generic318",
  "/scripts/nav.js?v=20261221-generic318",
  "/scripts/site-config.js",
  "/scripts/site-chrome.js?v=1",
  "/scripts/site-shell.js?v=20261221-generic318",
  "/scripts/site-sections.js?v=20261221-generic318",
  "/scripts/supabase.js",
  "/scripts/config.js",
  "/scripts/home-dashboard.js?v=20261221-generic318",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map(async (path) => {
        const response = await fetch(new Request(new URL(path, self.location.origin), { cache: "reload" }));
        if (response.ok && !response.redirected) await cache.put(path, response);
      })))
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

  const cacheKey = new Request(`${url.origin}${url.pathname}${url.searchParams.has("v") ? `?v=${url.searchParams.get("v")}` : ""}`);
  if (request.mode === "navigate" && url.pathname.endsWith(".html")) {
    const clean = new URL(url);
    clean.pathname = url.pathname === "/index.html" ? "/" : url.pathname.slice(0, -5);
    event.respondWith(Response.redirect(clean.href, 308));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      if (url.searchParams.get("offline") === "1") {
        return await cache.match(cacheKey) || await cache.match(OFFLINE_URL);
      }
      try {
        // Network-first with a hard timeout: a hanging fetch (flaky
        // PWA network / SW update) used to leave taps on People/nav
        // doing nothing half the time. Fall back to the cached page
        // fast; the network copy still refreshes the cache behind it.
        const network = fetch(request).then(async (response) => {
          if (response.ok && !response.redirected) await cache.put(cacheKey, response.clone());
          return response;
        });
        const cachedPage = await cache.match(cacheKey)
          || (!url.pathname.endsWith(".html")
            ? await cache.match(new Request(`${url.origin}${url.pathname}.html`)) : null);
        if (cachedPage) {
          const winner = await Promise.race([
            network.catch(() => null),
            new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
          ]);
          if (winner) return winner;
          event.waitUntil(network.catch(() => null));
          return cachedPage;
        }
        return await network;
      } catch (error) {
        const cached = await cache.match(cacheKey)
          // Older cached clean pages may be stored under their .html key.
          || (!url.pathname.endsWith(".html")
            ? await cache.match(new Request(`${url.origin}${url.pathname}.html`)) : null);
        if (cached) return cached;
        const fallback = await cache.match(OFFLINE_URL);
        if (fallback) return fallback;
        return new Response("<!doctype html><title>TheDayBoard</title><p>Connection hiccup — <a href=\"/\">reload</a></p>", { headers: { "Content-Type": "text/html" } });
      }
    })());
    return;
  }

  // Stale-while-revalidate for static assets: serve the cached copy
  // instantly (no network wait on repeat navigation), refresh it in the
  // background. A new deploy still lands fresh because CACHE_NAME bumps
  // and install precaches with cache:"reload".
  // Versioned (?v=) assets are immutable by URL (see vercel.json), so a
  // cached copy needs no background refresh at all — that re-downloaded
  // every CSS/JS file on every repeat visit for nothing.
  if (url.pathname.startsWith("/api/")) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(cacheKey);
    if (cached && url.searchParams.has("v")) return cached;
    const refresh = fetch(request)
      .then(async (response) => {
        if (response.ok && !response.redirected) await cache.put(cacheKey, response.clone());
        return response;
      })
      .catch(() => null);
    if (cached) {
      event.waitUntil(refresh);
      return cached;
    }
    const response = await refresh;
    if (response) return response;
    // Never serve offline HTML for CSS/JS/images — that unstyles pages.
    return new Response("", { status: 504, statusText: "Offline" });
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
