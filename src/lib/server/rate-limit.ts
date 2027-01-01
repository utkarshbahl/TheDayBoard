import { RATE_LIMITS, type RateLimitRouteKey } from "./constants";
import { jsonResponse } from "./http";

// Best-effort per-instance rate limiting (port of api/_rate-limit.js).
// Serverless instances are not shared, so this is an abuse brake,
// not a hard quota: it stops one client hammering an upstream
// (YouTube, Codeforces) from a single instance.

export function clientIp(request: Request): string {
  const forwarded = String(request.headers.get("x-forwarded-for") || "")
    .split(",")[0]
    .trim();
  return forwarded || String(request.headers.get("x-real-ip") || "").trim() || "unknown";
}

// Pure core, exported for tests: returns true when allowed.
export function createRateLimiter({
  windowMs,
  maxBuckets,
}: {
  windowMs: number;
  maxBuckets: number;
} = RATE_LIMITS): (key: string, limit: number, now?: number) => boolean {
  const store = new Map<string, number[]>();
  return function allow(key: string, limit: number, now: number = Date.now()): boolean {
    if (store.size > maxBuckets) {
      for (const [bucketKey, times] of store) {
        if (!times.some((t) => now - t < windowMs)) store.delete(bucketKey);
      }
    }
    const bucket = (store.get(key) ?? []).filter((t) => now - t < windowMs);
    bucket.push(now);
    store.set(key, bucket);
    return bucket.length <= limit;
  };
}

const allowRequest = createRateLimiter();

// Returns null when the request may proceed, or the legacy 429 JSON
// response (with Retry-After) when blocked. Unknown route keys pass,
// matching legacy.
export function checkRateLimit(
  request: Request,
  routeKey: RateLimitRouteKey,
  identity?: string,
): Response | null {
  const route = RATE_LIMITS.routes[routeKey];
  if (!route) return null;
  const key = `${routeKey}:${identity || clientIp(request)}`;
  if (allowRequest(key, route.limit)) return null;
  const retryAfter = Math.ceil(RATE_LIMITS.windowMs / 1000);
  return jsonResponse(
    { error: "Too many requests. Wait a minute and try again.", code: "rate_limited" },
    429,
    {
      "Retry-After": String(retryAfter),
      "X-RateLimit-Limit": String(route.limit),
      "Cache-Control": "no-store, private",
    },
  );
}
