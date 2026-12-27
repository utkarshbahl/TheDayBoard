// Best-effort per-instance rate limiting for API routes (v829).
// Serverless instances are not shared, so this is an abuse brake, not
// a hard quota: it stops one client hammering an upstream (YouTube,
// LeetCode, Codeforces) or the APK download from a single instance.
// Limits are central in scripts/config.js (RATE_LIMITS).
import { RATE_LIMITS } from "../scripts/config.js";

const buckets = new Map();

export function clientIp(request) {
  const forwarded = String(request.headers?.["x-forwarded-for"] || "")
    .split(",")[0].trim();
  return forwarded
    || String(request.headers?.["x-real-ip"] || "").trim()
    || request.socket?.remoteAddress
    || "unknown";
}

// Pure core, exported for the smoke test: returns true when allowed.
export function createRateLimiter({ windowMs, maxBuckets } = RATE_LIMITS) {
  const store = new Map();
  return function allow(key, limit, now = Date.now()) {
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
// Share one store across routes via the module-level map above is not
// needed: createRateLimiter's store is per-limiter, and this module is
// loaded once per instance, so buckets persist across requests.
void buckets;

// Returns true when the request may proceed. When blocked, sends the
// 429 JSON response itself (with Retry-After) and returns false.
export function checkRateLimit(request, response, routeKey, identity) {
  const route = RATE_LIMITS.routes[routeKey];
  if (!route) return true;
  const key = `${routeKey}:${identity || clientIp(request)}`;
  if (allowRequest(key, route.limit)) return true;
  const retryAfter = Math.ceil(RATE_LIMITS.windowMs / 1000);
  response.setHeader("Retry-After", String(retryAfter));
  response.setHeader("X-RateLimit-Limit", String(route.limit));
  response.setHeader("Cache-Control", "no-store, private");
  response.statusCode = 429;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({
    error: "Too many requests. Wait a minute and try again.",
    code: "rate_limited",
  }));
  return false;
}
