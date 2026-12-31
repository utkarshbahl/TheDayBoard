import { errorResponse } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Retired: Firebase keys are server-only now (api/firebase-data
// proxies the data). This route must never return a key again.
// Legacy answered 410 for every method, so all methods are wired.
function handler(): Response {
  return errorResponse("Gone", 410, { "Cache-Control": "private, no-store" });
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
