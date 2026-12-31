/// <reference lib="webworker" />
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkFirst,
  NetworkOnly,
  type PrecacheEntry,
  type RuntimeCaching,
  Serwist,
  StaleWhileRevalidate,
} from "serwist";

/**
 * Service worker (Serwist), ported from legacy sw.js (v1049):
 * precached shell, /offline document fallback, runtime caching,
 * push + notificationclick, skipWaiting/clientsClaim, and purging
 * old thedayboard-* caches on activate.
 *
 * Cache rules:
 * - /api/firebase-data: network-first, short-lived (live-ish data).
 * - every other /api/*: network-only — auth/personal data is never cached.
 * - pages: stale-while-revalidate (auth/admin/staff pages excluded).
 * - static assets/images/fonts: cache-first with expiry.
 */

declare const self: ServiceWorkerGlobalScope & {
  __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
};

const CACHE_VERSION = "v1";
const PAGES_CACHE = `thedayboard-pages-${CACHE_VERSION}`;
const ASSETS_CACHE = `thedayboard-assets-${CACHE_VERSION}`;
const IMAGES_CACHE = `thedayboard-images-${CACHE_VERSION}`;
const FIREBASE_CACHE = `thedayboard-firebase-${CACHE_VERSION}`;
const CURRENT_CACHES = new Set([PAGES_CACHE, ASSETS_CACHE, IMAGES_CACHE, FIREBASE_CACHE]);

const NEVER_CACHE_PAGES = new Set(["/signin", "/admin", "/staff"]);

const runtimeCaching: RuntimeCaching[] = [
  {
    // Live-ish shared data: fresh when possible, brief cache fallback.
    matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname === "/api/firebase-data",
    handler: new NetworkFirst({
      cacheName: FIREBASE_CACHE,
      networkTimeoutSeconds: 3,
      plugins: [
        new ExpirationPlugin({ maxEntries: 8, maxAgeSeconds: 5 * 60, purgeOnQuotaError: true }),
      ],
    }),
  },
  {
    // Auth/personal API responses must never touch the cache.
    matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/api/"),
    handler: new NetworkOnly(),
  },
  {
    // Pages: instant repeat visits, refreshed in the background.
    matcher: ({ request, url, sameOrigin }) =>
      sameOrigin &&
      request.mode === "navigate" &&
      !NEVER_CACHE_PAGES.has(url.pathname),
    handler: new StaleWhileRevalidate({
      cacheName: PAGES_CACHE,
      plugins: [
        new ExpirationPlugin({ maxEntries: 64, maxAgeSeconds: 7 * 24 * 60 * 60, purgeOnQuotaError: true }),
      ],
    }),
  },
  {
    // Hashed Next assets + brand assets: immutable by URL.
    matcher: ({ url, sameOrigin }) =>
      sameOrigin &&
      (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/assets/")),
    handler: new CacheFirst({
      cacheName: ASSETS_CACHE,
      plugins: [
        new ExpirationPlugin({ maxEntries: 128, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true }),
      ],
    }),
  },
  {
    matcher: ({ request, url }) =>
      request.destination === "image" ||
      request.destination === "font" ||
      url.hostname === "fonts.gstatic.com",
    handler: new CacheFirst({
      cacheName: IMAGES_CACHE,
      plugins: [
        new ExpirationPlugin({ maxEntries: 128, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true }),
      ],
    }),
  },
  {
    // Remaining same-origin GETs (scripts/styles not covered above).
    matcher: ({ request, sameOrigin }) =>
      sameOrigin && ["script", "style", "worker"].includes(request.destination),
    handler: new StaleWhileRevalidate({ cacheName: ASSETS_CACHE }),
  },
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
  fallbacks: {
    entries: [
      {
        url: "/offline",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
});

serwist.addEventListeners();

// Purge legacy/old-version thedayboard-* caches; Serwist owns its own
// precache cache, which is left alone.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("thedayboard-") && !CURRENT_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => undefined),
  );
});

self.addEventListener("message", (event) => {
  if ((event.data as { type?: string } | null)?.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

/* Push notifications, ported from legacy sw.js. */
interface PushPayload {
  title?: unknown;
  body?: unknown;
  url?: unknown;
  tag?: unknown;
  type?: unknown;
}

function sameOriginTarget(raw: unknown): URL {
  const target = new URL(String(raw || "/"), self.registration.scope);
  if (target.origin !== self.location.origin) target.href = self.registration.scope;
  return target;
}

self.addEventListener("push", (event: PushEvent) => {
  let payload: PushPayload = {};
  try {
    payload = (event.data?.json() as PushPayload) || {};
  } catch {
    payload = {};
  }
  const title = String(payload.title || "TheDayBoard").slice(0, 80);
  const body = String(payload.body || "You have a new update.").slice(0, 200);
  const target = sameOriginTarget(payload.url);
  const icon = new URL("/assets/thedayboard-logo-square.svg", self.location.origin).href;

  event.waitUntil(
    (async () => {
      if (payload.type === "message") {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (windows.some((client) => client.visibilityState === "visible" && client.focused)) return;
      }
      await self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        tag: String(payload.tag || `dayboard-${String(payload.type || "update")}`).slice(0, 100),
        data: { url: `${target.pathname}${target.search}${target.hash}` },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  const target = sameOriginTarget(
    (event.notification.data as { url?: unknown } | null)?.url,
  );
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const appClients = clients.filter(
        (client) => new URL(client.url).origin === self.location.origin,
      );
      const existing = appClients.find((client) => client.focused) || appClients[0];
      if (existing) {
        try {
          const navigated = await existing.navigate(target.href);
          await (navigated || existing).focus();
        } catch {
          await self.clients.openWindow(target.href);
        }
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});
