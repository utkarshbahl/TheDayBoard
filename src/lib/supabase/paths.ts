import { API_PREFIX, API_ROUTES, ROUTES } from "@/lib/config/routes";

// Pure route-classification helpers for the login gate. Kept free of
// next/server and Supabase imports so middleware logic is unit-testable
// and reusable from client components (e.g. ProfileGate).

/** Routes reachable without a session. Everything else requires sign-in. */
const PUBLIC_PATHS = new Set([
  ROUTES.signin,
  ROUTES.authCallback,
  API_ROUTES.siteConfig,
  API_ROUTES.appIcon,
  API_ROUTES.firebaseConfig,
  ROUTES.offline,
  ROUTES.staff,
  "/manifest.webmanifest",
  "/sw.js",
  "/robots.txt",
  "/sitemap.xml",
  "/favicon.ico",
]);

const PUBLIC_PREFIXES = ["/auth/", "/assets/", "/_next/"];

const STATIC_ASSET =
  /\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|js|mjs|woff2?|ttf|otf|map|txt|xml|webmanifest|json)$/i;

export function isPublicPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (PUBLIC_PATHS.has(path)) return true;
  if (PUBLIC_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  return STATIC_ASSET.test(path);
}

export function isSigninPath(pathname: string): boolean {
  return pathname === ROUTES.signin || pathname === `${ROUTES.signin}/`;
}

/**
 * Sanitise a post-sign-in destination: same-site absolute paths only,
 * never protocol-relative ("//host"), never back to /signin itself.
 * Mirrors the return-path guard in legacy scripts/signin.js.
 */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw?.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return fallback;
  }
  try {
    const url = new URL(raw, "https://thedayboard.invalid");
    if (url.origin !== "https://thedayboard.invalid") return fallback;
    if (isSigninPath(url.pathname)) return fallback;
    // Never land back on the auth callback, the offline page, or a
    // removed route after sign-in.
    if (url.pathname.startsWith("/auth/") || url.pathname === ROUTES.offline) return fallback;
    if (isRemovedPath(url.pathname)) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/** Removed pages: always 404, never a sign-in redirect. Removed
 * API endpoints need no entry here — any /api/* path outside the
 * central API_ROUTES registry 404s the same way. */
const REMOVED_PATHS = new Set(["/about", "/messages", "/people", "/split"]);
const KNOWN_API_PATHS: ReadonlySet<string> = new Set(Object.values(API_ROUTES));

export function isRemovedPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (REMOVED_PATHS.has(path)) return true;
  return path.startsWith(API_PREFIX) && !KNOWN_API_PATHS.has(path);
}

/**
 * Path -> Admin Page Access visibility key (mirrors SECTIONS
 * visibilityKey in @/lib/config/site; kept pure here so middleware
 * does not pull the icon registry into the edge bundle — a unit
 * test asserts the two stay in step). "auth" is the sign-in
 * requirement row: is_public=false means Required (the seed).
 */
export const VISIBILITY_KEY_BY_PATH: Readonly<Record<string, string>> = {
  [ROUTES.laundry]: "laundry",
  [ROUTES.mess]: "mess",
  [ROUTES.bus]: "bus",
  [ROUTES.curriculum]: "curriculum",
  [ROUTES.dates]: "dates",
  [ROUTES.placements]: "placements",
  [ROUTES.clubs]: "clubs",
  [ROUTES.lostFound]: "lost-found",
  [ROUTES.coding]: "coding-leaderboard",
  [ROUTES.games]: "games",
  [ROUTES.listen]: "listen",
};

export type PageAccessDecision = "allow" | "signin" | "unavailable";

/**
 * Page Access decision for a document route.
 * - Hidden section (is_public=false): unavailable on direct URL for
 *   everyone, signed in or not (legacy section-visibility.js hid
 *   the page itself; /admin stays reachable to restore it).
 * - Sign-in Required (auth row false, missing, or unreadable —
 *   fail closed): anonymous goes to sign-in. This is the seeded
 *   default and the locked login gate.
 * - Sign-in Optional (auth row explicitly true, set by an Admin):
 *   anonymous may view non-hidden sections. API routes are gated
 *   separately in middleware and never open up with this toggle.
 */
export function pageAccessDecision(input: {
  pathname: string;
  signedIn: boolean;
  visibility: Readonly<Record<string, boolean>> | null;
}): PageAccessDecision {
  const path = input.pathname.length > 1 ? input.pathname.replace(/\/+$/, "") : input.pathname;
  const key = VISIBILITY_KEY_BY_PATH[path];
  if (key && input.visibility?.[key] === false) return "unavailable";
  if (input.signedIn) return "allow";
  return input.visibility?.auth === true ? "allow" : "signin";
}
