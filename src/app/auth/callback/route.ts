import { type NextRequest, NextResponse } from "next/server";
import { ROUTES } from "@/lib/config/routes";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { safeNextPath } from "@/lib/supabase/paths";
import { tryCreateServerSupabase } from "@/lib/supabase/server";

// OAuth landing: Supabase redirects here with ?code= after Google sign-in
// (PKCE). Exchange the code for a session (cookies are written through
// the server client), then continue to ?next= (or the legacy ?return=)
// or home. Any failure lands back on /signin with a mapped error code —
// provider error text is never reflected into the page.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const cookieNext = request.cookies.get(STORAGE_KEYS.authNextCookie)?.value;
  const next = safeNextPath(searchParams.get("next") ?? searchParams.get("return") ?? cookieNext);

  const fail = (error: string) => {
    const url = new URL(ROUTES.signin, origin);
    url.searchParams.set("error", error);
    if (next !== "/") url.searchParams.set("next", next);
    const response = NextResponse.redirect(url);
    // A failed attempt must not leave a stale destination behind
    // for a later, unrelated sign-in to inherit.
    response.cookies.delete(STORAGE_KEYS.authNextCookie);
    return response;
  };

  if (searchParams.get("error")) return fail("auth_failed");

  const code = searchParams.get("code");
  if (!code) return fail("missing_code");

  const supabase = await tryCreateServerSupabase();
  if (!supabase) return fail("config_unavailable");

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return fail("auth_failed");

  const response = NextResponse.redirect(new URL(next, origin));
  response.cookies.delete(STORAGE_KEYS.authNextCookie);
  return response;
}
