import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { getSupabaseEnvConfig } from "./config";

export { isPublicPath, isSigninPath, safeNextPath } from "./paths";

export interface SessionUpdate {
  /** Response carrying any refreshed session cookies; return or copy them. */
  response: NextResponse;
  /** Verified user (auth.getClaims), or null when signed out / unconfigured. */
  user: { id: string; email: string | null } | null;
  /** False when this deployment has no Supabase env config at all. */
  configured: boolean;
}

/**
 * Refresh the Supabase session for this request and verify the user with
 * auth.getClaims() (local JWKS verification for asymmetric keys, Auth
 * server fallback for symmetric — never trust getSession() alone for
 * the login gate; getUser() cost a Sydney round-trip on EVERY request
 * and made the whole site feel slow, 2027-01-01). Requests with no
 * auth cookie at all skip verification entirely. Refreshed cookies are
 * written onto the returned response; when the caller redirects instead,
 * it must copy those cookies onto the redirect response.
 *
 * When Supabase env config is missing (e.g. a preview deployment without
 * env vars) this does not throw: configured=false and user=null, and the
 * caller decides how to degrade.
 */
export async function updateSession(request: NextRequest): Promise<SessionUpdate> {
  const config = getSupabaseEnvConfig();
  if (!config) {
    return { response: NextResponse.next({ request }), user: null, configured: false };
  }

  // Signed-out fast path: no Supabase auth cookie => no session to
  // refresh or verify. Previously getUser() still ran (network call
  // to ap-southeast-2) on every public page and prefetch.
  const hasAuthCookie = request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token"));
  if (!hasAuthCookie) {
    return { response: NextResponse.next({ request }), user: null, configured: true };
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Do not run code between createServerClient and getClaims(): a stray
  // await here can desync the refreshed cookies from the response.
  let user: SessionUpdate["user"] = null;
  // A stale/malformed auth cookie (bad exp claim, revoked refresh
  // token) must not linger: clear it so the browser stops replaying
  // it on every request and the user gets one clean sign-in.
  const clearStaleAuthCookies = () => {
    for (const cookie of request.cookies.getAll()) {
      if (cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token")) {
        response.cookies.set(cookie.name, "", { path: "/", maxAge: 0 });
      }
    }
  };
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (data?.claims?.sub) {
      user = {
        id: data.claims.sub,
        email: typeof data.claims.email === "string" ? data.claims.email : null,
      };
    } else if (error) {
      clearStaleAuthCookies();
    }
  } catch {
    // Auth server unreachable: treat as signed out rather than crashing
    // every route. Public paths still pass; the gate redirects the rest.
    // Keep cookies here: a transient Auth outage must not sign
    // everyone out. Only a definite invalid-token error clears them.
    user = null;
  }

  return { response, user, configured: true };
}
