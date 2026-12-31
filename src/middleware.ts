import { type NextRequest, NextResponse } from "next/server";
import { isPublicPath, isRemovedPath, isSigninPath, safeNextPath } from "@/lib/supabase/paths";
import { updateSession } from "@/lib/supabase/middleware";

// Login gate: every route requires a verified Supabase session except
// /signin, /auth/callback, /api/site-config, /api/app-icon, /offline and
// static assets (see isPublicPath). Signed-in users visiting /signin go
// straight to their destination.
//
// Degraded mode: if this deployment has no Supabase env config (preview
// without env vars), nothing crashes — public paths pass through and
// everything else redirects to /signin?config=unavailable, where the
// sign-in page explains sign-in is not configured yet instead of looping
// or 500ing. API routes get a 401 JSON body instead of an HTML redirect.
export async function middleware(request: NextRequest) {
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
  if (user) return response;

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const signinUrl = new URL("/signin", request.url);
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
