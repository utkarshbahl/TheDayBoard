// Pure route-classification helpers for the login gate. Kept free of
// next/server and Supabase imports so middleware logic is unit-testable
// and reusable from client components (e.g. ProfileGate).

/** Routes reachable without a session. Everything else requires sign-in. */
const PUBLIC_PATHS = new Set([
  "/signin",
  "/auth/callback",
  "/api/site-config",
  "/api/app-icon",
  "/api/firebase-config",
  "/offline",
  "/staff",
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
  return pathname === "/signin" || pathname === "/signin/";
}

/**
 * Sanitise a post-sign-in destination: same-site absolute paths only,
 * never protocol-relative ("//host"), never back to /signin itself.
 * Mirrors the return-path guard in legacy scripts/signin.js.
 */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return fallback;
  }
  try {
    const url = new URL(raw, "https://thedayboard.invalid");
    if (url.origin !== "https://thedayboard.invalid") return fallback;
    if (isSigninPath(url.pathname)) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/** Removed features: always 404, never a sign-in redirect. */
const REMOVED_PATHS = new Set([
  "/about",
  "/messages",
  "/people",
  "/split",
  "/api/android-app",
  "/api/leetcode-stats",
  "/api/codeforces-problems",
]);

export function isRemovedPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return REMOVED_PATHS.has(path);
}
