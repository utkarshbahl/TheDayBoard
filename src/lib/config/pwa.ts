import { ROUTES } from "@/lib/config/routes";

/**
 * Central PWA / service-worker constants.
 * Kept dependency-light (routes only) so the service worker bundle
 * never pulls in UI code. The sign-out cache purge and the worker
 * read the same cache names from here, so they cannot drift.
 */

// v2 (2027-01-01): purge v1 caches — stale HTML was served for
// seconds after a deploy, then swapped ("old page, then updated").
const CACHE_VERSION = "v2";

export const PWA = {
  cachePrefix: "thedayboard-",
  caches: {
    pages: `thedayboard-pages-${CACHE_VERSION}`,
    assets: `thedayboard-assets-${CACHE_VERSION}`,
    images: `thedayboard-images-${CACHE_VERSION}`,
    firebase: `thedayboard-firebase-${CACHE_VERSION}`,
  },
  /** Cache-name prefixes dropped on sign-out / account change. */
  personalCachePrefixes: ["thedayboard-pages-", "thedayboard-images-"],
  /** Pages cached for offline use — exactly what /offline links to. */
  offlinePages: [ROUTES.home, ROUTES.mess, ROUTES.bus, ROUTES.curriculum, ROUTES.laundry, ROUTES.offline],
  firebaseCache: { networkTimeoutSeconds: 3, maxEntries: 8, maxAgeSeconds: 5 * 60 },
  // No network timeout: online navigations always wait for fresh
  // HTML; the cached copy is only for when the network fails
  // (offline). A 3s timeout served the old page, then it updated.
  pagesCache: { maxEntries: 16, maxAgeSeconds: 7 * 24 * 60 * 60 },
  assetsCache: {
    maxEntries: 128,
    maxAgeSeconds: 30 * 24 * 60 * 60,
    pathPrefixes: ["/_next/static/"],
  },
  imagesCache: { maxEntries: 128, maxAgeSeconds: 30 * 24 * 60 * 60, fontHost: "fonts.gstatic.com" },
  messages: { skipWaiting: "SKIP_WAITING", purgePersonalCaches: "PURGE_PERSONAL_CACHES" },
  push: {
    // Mirrors SITE.name; site.ts imports icons, which must stay out
    // of the service-worker bundle. A unit test locks the two equal.
    defaultTitle: "TheDayBoard",
    defaultBody: "You have a new update.",
    maxTitleLength: 80,
    maxBodyLength: 200,
    maxTagLength: 100,
    tagPrefix: "dayboard-",
    defaultType: "update",
    messageType: "message",
    iconSize: 192,
  },
} as const;
