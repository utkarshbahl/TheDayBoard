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
import { PWA } from "@/lib/config/pwa";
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

const CURRENT_CACHES = new Set<string>(Object.values(PWA.caches));
const OFFLINE_PAGES = new Set<string>(PWA.offlinePages);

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
      cacheName: PWA.caches.firebase,
      networkTimeoutSeconds: PWA.firebaseCache.networkTimeoutSeconds,
      plugins: [
        new ExpirationPlugin({
          maxEntries: PWA.firebaseCache.maxEntries,
          maxAgeSeconds: PWA.firebaseCache.maxAgeSeconds,
          purgeOnQuotaError: true,
        }),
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
      cacheName: PWA.caches.pages,
      matchOptions: { ignoreSearch: true },
      plugins: [
        noRedirectCachePlugin,
        new ExpirationPlugin({
          maxEntries: PWA.pagesCache.maxEntries,
          maxAgeSeconds: PWA.pagesCache.maxAgeSeconds,
          purgeOnQuotaError: true,
        }),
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
    // Brand assets are unversioned URLs: revalidate in background so
    // a changed logo/wallpaper is not stuck for 30 days.
    matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/assets/"),
    handler: new StaleWhileRevalidate({ cacheName: PWA.caches.assets }),
  },
  {
    // Hashed Next assets: immutable by URL.
    matcher: ({ url, sameOrigin }) =>
      sameOrigin &&
      PWA.assetsCache.pathPrefixes.some((prefix) => url.pathname.startsWith(prefix)),
    handler: new CacheFirst({
      cacheName: PWA.caches.assets,
      plugins: [
        new ExpirationPlugin({
          maxEntries: PWA.assetsCache.maxEntries,
          maxAgeSeconds: PWA.assetsCache.maxAgeSeconds,
          purgeOnQuotaError: true,
        }),
      ],
    }),
  },
  {
    matcher: ({ request, url, sameOrigin }) =>
      (sameOrigin && (request.destination === "image" || request.destination === "font")) ||
      url.hostname === PWA.imagesCache.fontHost,
    handler: new CacheFirst({
      cacheName: PWA.caches.images,
      plugins: [
        new ExpirationPlugin({
          maxEntries: PWA.imagesCache.maxEntries,
          maxAgeSeconds: PWA.imagesCache.maxAgeSeconds,
          purgeOnQuotaError: true,
        }),
      ],
    }),
  },
  {
    // Remaining same-origin GETs (scripts/styles not covered above).
    matcher: ({ request, sameOrigin }) =>
      sameOrigin && ["script", "style", "worker"].includes(request.destination),
    handler: new StaleWhileRevalidate({ cacheName: PWA.caches.assets }),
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
            .filter((key) => key.startsWith(PWA.cachePrefix) && !CURRENT_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => undefined),
  );
});

self.addEventListener("message", (event) => {
  const type = (event.data as { type?: string } | null)?.type;
  if (type === PWA.messages.skipWaiting) {
    void self.skipWaiting();
  }
  if (type === PWA.messages.purgePersonalCaches) {
    // Sign-out / account change: drop cached pages + images so the
    // next user on this device never sees the previous shell/state.
    event.waitUntil(
      Promise.all([caches.delete(PWA.caches.pages), caches.delete(PWA.caches.images)]).then(() => undefined),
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
  const target = new URL(String(raw || ROUTES.home), self.registration.scope);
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
  const title = String(payload.title || PWA.push.defaultTitle).slice(0, PWA.push.maxTitleLength);
  const body = String(payload.body || PWA.push.defaultBody).slice(0, PWA.push.maxBodyLength);
  const target = sameOriginTarget(payload.url);
  const icon = new URL(`${API_ROUTES.appIcon}?size=${PWA.push.iconSize}`, self.location.origin).href;

  event.waitUntil(
    (async () => {
      // Legacy: a message push while the app is visible+focused is
      // already on screen — never double-notify.
      if (payload.type === PWA.push.messageType) {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (windows.some((c) => c.visibilityState === "visible" && c.focused)) return;
      }
      await self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        tag: String(
          payload.tag || `${PWA.push.tagPrefix}${String(payload.type || PWA.push.defaultType)}`,
        ).slice(0, PWA.push.maxTagLength),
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
