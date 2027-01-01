import { type NextRequest, NextResponse } from "next/server";
import { API_PREFIX, ROUTES } from "@/lib/config/routes";
import { getSupabaseEnvConfig } from "@/lib/supabase/config";
import { updateSession } from "@/lib/supabase/middleware";
import {
  isPublicPath,
  isRemovedPath,
  isSigninPath,
  pageAccessDecision,
  safeNextPath,
} from "@/lib/supabase/paths";

// Login gate + Admin Page Access, enforced server-side:
// - Every route requires a verified Supabase session except
//   /signin, /auth/callback, /api/site-config, /api/app-icon,
//   /offline and static assets (see isPublicPath), UNLESS an Admin
//   set Page Access sign-in to Optional (auth row is_public=true;
//   seeded Required, missing/unreadable fails closed to Required).
//   API routes never open up with that toggle.
// - A section an Admin hid is unavailable on direct URL too, not
//   just missing from nav (legacy section-visibility.js).
// Signed-in users visiting /signin go straight to their destination.
//
// Degraded mode: if this deployment has no Supabase env config
// (preview without env vars), nothing crashes — public paths pass
// through and everything else redirects to
// /signin?config=unavailable. API routes get a 401 JSON body.

const VISIBILITY_CACHE_MS = 60_000;
let visibilityCache: { at: number; rows: Record<string, boolean> | null } | null = null;

/** site_section_visibility rows (anyone-can-view RLS), briefly cached. */
let visibilityRefreshing = false;

async function fetchVisibility(): Promise<Record<string, boolean> | null> {
  // Stale-while-revalidate: this runs in the proxy on EVERY page
  // request, so never make navigation wait on a Sydney round-trip
  // when we already have rows — serve them and refresh behind.
  // Only a cold instance (no cache at all) waits, once.
  if (visibilityCache) {
    if (Date.now() - visibilityCache.at >= VISIBILITY_CACHE_MS && !visibilityRefreshing) {
      visibilityRefreshing = true;
      void refreshVisibility().finally(() => {
        visibilityRefreshing = false;
      });
    }
    return visibilityCache.rows;
  }
  return refreshVisibility();
}

async function refreshVisibility(): Promise<Record<string, boolean> | null> {
  const config = getSupabaseEnvConfig();
  if (!config) return null;
  try {
    const response = await fetch(
      `${config.url}/rest/v1/site_section_visibility?select=section_key,is_public`,
      {
        headers: { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}` },
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!response.ok) throw new Error(`visibility ${response.status}`);
    const rows = (await response.json()) as { section_key?: unknown; is_public?: unknown }[];
    const map: Record<string, boolean> = {};
    for (const row of Array.isArray(rows) ? rows : []) {
      if (typeof row.section_key === "string" && typeof row.is_public === "boolean") {
        map[row.section_key] = row.is_public;
      }
    }
    visibilityCache = { at: Date.now(), rows: map };
    return map;
  } catch {
    // Unreadable: fail closed on sign-in, never blank a section on
    // a transient error (legacy kept content when the load failed).
    visibilityCache = { at: Date.now(), rows: null };
    return null;
  }
}

function unavailableResponse(): NextResponse {
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Temporarily unavailable</title></head><body style="font-family:system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100dvh;padding:24px;box-sizing:border-box"><main style="max-width:420px;text-align:center"><p style="letter-spacing:.12em;font-size:12px;font-weight:700;opacity:.6">TEMPORARILY UNAVAILABLE</p><h1 style="font-size:28px">This section is currently unavailable.</h1><p>Please check back later.</p><p><a href="/">Go home</a></p></main></body></html>`,
    {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
    },
  );
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { response, user, configured } = await updateSession(request);

  const redirectWithSessionCookies = (url: URL) => {
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) {
      redirect.cookies.set(cookie);
    }
    return redirect;
  };

  if (user && isSigninPath(pathname)) {
    const next = safeNextPath(
      request.nextUrl.searchParams.get("next") ?? request.nextUrl.searchParams.get("return"),
    );
    return redirectWithSessionCookies(new URL(next, request.url));
  }

  if (isRemovedPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/removed-route";
    url.search = "";
    return NextResponse.rewrite(url, { status: 404 });
  }
  if (isPublicPath(pathname)) return response;

  if (pathname.startsWith(API_PREFIX)) {
    return user ? response : NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const visibility = configured ? await fetchVisibility() : null;
  const decision = pageAccessDecision({ pathname, signedIn: Boolean(user), visibility });
  if (decision === "allow") return response;
  if (decision === "unavailable") return unavailableResponse();

  const signinUrl = new URL(ROUTES.signin, request.url);
  signinUrl.searchParams.set("next", `${pathname}${search}`);
  if (!configured) signinUrl.searchParams.set("config", "unavailable");
  return redirectWithSessionCookies(signinUrl);
}

export const config = {
  matcher: [
    // Everything except Next internals and static files. Public app
    // routes (/signin, /offline, /api/site-config, ...) still pass
    // through middleware so the session cookies stay refreshed; the
    // gate logic above lets them through without a session.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpe?g|gif|webp|avif|ico|css|js|mjs|woff2?|ttf|otf|map|txt|xml|webmanifest)$).*)",
  ],
};
