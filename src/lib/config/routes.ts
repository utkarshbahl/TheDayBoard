// Central route registry: every internal path in the app comes
// from here — components, data, middleware, service worker and
// the section registry in site.ts. No route string literals
// anywhere else.
export const ROUTES = {
  home: "/",
  signin: "/signin",
  authCallback: "/auth/callback",
  admin: "/admin",
  staff: "/staff",
  offline: "/offline",
  laundry: "/laundry",
  mess: "/mess-menu",
  bus: "/bus-timings",
  curriculum: "/curriculum",
  dates: "/dates",
  placements: "/placements",
  clubs: "/clubs",
  lostFound: "/lost-found",
  coding: "/coding-leaderboard",
  games: "/games",
  listen: "/listen",
  profile: "/profile",
} as const;

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES];

/** Every Route Handler path, same registry. Middleware 404s any
 * other /api/* path, so removed endpoints stay gone without
 * naming them anywhere in the codebase. */
export const API_PREFIX = "/api/";
export const API_ROUTES = {
  siteConfig: "/api/site-config",
  appIcon: "/api/app-icon",
  firebaseConfig: "/api/firebase-config",
  firebaseData: "/api/firebase-data",
  push: "/api/push",
  youtubeSearch: "/api/youtube-search",
  codeforcesStats: "/api/codeforces-stats",
} as const;

export type ApiRoutePath = (typeof API_ROUTES)[keyof typeof API_ROUTES];
