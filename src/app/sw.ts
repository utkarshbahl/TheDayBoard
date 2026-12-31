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
import { API_PREFIX, API_ROUTES, ROUTES } from "@/lib/config/routes";

/**
 * Service worker (Serwist), ported from legacy sw.js (v1049):
 * precached shell, /offline document fallback, runtime caching,
 * push + notificationclick, skipWaiting/clientsClaim, and purging
 * old thedayboard-* caches on activate.
 *
 * Cache rules:
 * - /api/firebase-data: network-first, short-lived (live-ish data).
 * - every other /api/*: network-only — auth/personal data is never cached.
 * - pages: network-first ONLY for the offline allowlist (home, mess,
 *   bus, academics, laundry, offline — the pages /offline links to,
 *   all shared campus data); every other navigation is
 *   network-only so login-gated/personal documents are never cached
 *   or served after sign-out. Sign-out purges page/image caches.
 * - static assets/fonts: cache-first with expiry; cross-origin
 *   avatars/photos are never cached.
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

const OFFLINE_PAGES = new Set([
  "/",
  ROUTES.mess,
  ROUTES.bus,
  ROUTES.curriculum,
  ROUTES.laundry,
  ROUTES.offline,
]);

// Never cache a redirected response under the requested URL: a
// signed-out navigation to a gated page redirects to /signin, and
// caching that body as /mess-menu (etc.) would serve sign-in HTML
// offline and after sign-in. Only the real page is cached.
const noRedirectCachePlugin = {
  cacheWillUpdate: async ({ response }: { response: Response }) =>
    response.redirected || new URL(response.url).pathname === ROUTES.signin ? null : response,
};

const runtimeCaching: RuntimeCaching[] = [
  {
    // Live-ish shared data: fresh when possible, brief cache fallback.
    matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname === API_ROUTES.firebaseData,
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
    matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith(API_PREFIX),
    handler: new NetworkOnly(),
  },
  {
    // Offline allowlist pages only: fresh online, cached copy offline
    // (query ignored so /mess-menu?offline=1 hits the cached page).
    matcher: ({ request, url, sameOrigin }) =>
      sameOrigin && request.mode === "navigate" && OFFLINE_PAGES.has(url.pathname),
    handler: new NetworkFirst({
      cacheName: PAGES_CACHE,
      networkTimeoutSeconds: 3,
      plugins: [
        noRedirectCachePlugin,
        new ExpirationPlugin({ maxEntries: 16, maxAgeSeconds: 7 * 24 * 60 * 60, purgeOnQuotaError: true }),
      ],
    }),
    method: "GET",
  },
  {
    // Every other navigation: network-only, /offline fallback below.
    matcher: ({ request, sameOrigin }) => sameOrigin && request.mode === "navigate",
    handler: new NetworkOnly(),
    method: "GET",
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
    matcher: ({ request, url, sameOrigin }) =>
      (sameOrigin && (request.destination === "image" || request.destination === "font")) ||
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
        url: ROUTES.offline,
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
  const type = (event.data as { type?: string } | null)?.type;
  if (type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
  if (type === "PURGE_PERSONAL_CACHES") {
    // Sign-out / account change: drop cached pages + images so the
    // next user on this device never sees the previous shell/state.
    event.waitUntil(
      Promise.all([caches.delete(PAGES_CACHE), caches.delete(IMAGES_CACHE)]).then(() => undefined),
    );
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
