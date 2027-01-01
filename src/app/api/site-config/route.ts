import { isMissingServerEnvError, requireServerEnv } from "@/lib/env";
import { errorResponse, jsonResponse, methodNotAllowed, originMatchesHost } from "@/lib/server/http";
import { checkRateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Single central browser-safe config from env only (port of
// api/site-config.js). Never returns SUPABASE_SERVICE_ROLE_KEY or
// VAPID_PRIVATE_KEY. Same-origin only.
async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed("GET");
  // Legacy quirk preserved: this route shares the firebaseData
  // rate-limit bucket.
  const limited = await checkRateLimit(request, "firebaseData");
  if (limited) return limited;
  if (!originMatchesHost(request)) return errorResponse("Forbidden", 403);
  try {
    const cfg = {
      supabaseUrl: requireServerEnv("SUPABASE_URL"),
      supabaseAnonKey: requireServerEnv("SUPABASE_ANON_KEY"),
      vapidPublicKey: requireServerEnv("VAPID_PUBLIC_KEY"),
      vapidSubject: requireServerEnv("VAPID_SUBJECT"),
    };
    // Public browser config only (anon key + VAPID public key — the
    // same values every browser receives). CDN-cache it so page
    // loading never waits on a function invocation for config.
    return jsonResponse(cfg, 200, {
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    });
  } catch (error) {
    if (isMissingServerEnvError(error)) return errorResponse("Not configured", 503);
    throw error;
  }
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
