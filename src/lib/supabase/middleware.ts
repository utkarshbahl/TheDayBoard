import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { getSupabaseEnvConfig } from "./config";

export { isPublicPath, isSigninPath, safeNextPath } from "./paths";

export interface SessionUpdate {
  /** Response carrying any refreshed session cookies; return or copy them. */
  response: NextResponse;
  /** Verified user (auth.getUser), or null when signed out / unconfigured. */
  user: User | null;
  /** False when this deployment has no Supabase env config at all. */
  configured: boolean;
}

/**
 * Refresh the Supabase session for this request and verify the user with
 * auth.getUser() (which validates the token with the Auth server — never
 * trust getSession() alone for the login gate). Refreshed cookies are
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

  // Do not run code between createServerClient and getUser(): a stray
  // await here can desync the refreshed cookies from the response.
  let user: User | null = null;
  try {
    const { data } = await supabase.auth.getUser();
    user = data.user;
  } catch {
    // Auth server unreachable: treat as signed out rather than crashing
    // every route. Public paths still pass; the gate redirects the rest.
    user = null;
  }

  return { response, user, configured: true };
}
