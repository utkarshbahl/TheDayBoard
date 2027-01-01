import { RATE_LIMITS, type RateLimitRouteKey } from "./constants";
import { jsonResponse } from "./http";

// Rate limiting: durable across serverless instances via Upstash
// Redis when UPSTASH_REDIS_REST_URL/TOKEN are set (SDK dynamically
// imported, server-only); otherwise the per-instance in-memory
// brake below. Upstash errors/timeouts fail open to memory — a
// limiter must never slow or break the request it protects.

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

type UpstashLimiter = { limit: (key: string) => Promise<{ success: boolean }> };
const upstashLimiters = new Map<number, Promise<UpstashLimiter | null>>();

function upstashLimiter(limit: number): Promise<UpstashLimiter | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return Promise.resolve(null);
  let cached = upstashLimiters.get(limit);
  if (!cached) {
    cached = (async () => {
      try {
        const [{ Ratelimit }, { Redis }] = await Promise.all([
          import("@upstash/ratelimit"),
          import("@upstash/redis"),
        ]);
        return new Ratelimit({
          redis: new Redis({ url, token }),
          limiter: Ratelimit.slidingWindow(limit, `${Math.ceil(RATE_LIMITS.windowMs / 1000)} s`),
          prefix: "thedayboard",
          analytics: false,
        }) as UpstashLimiter;
      } catch {
        return null;
      }
    })();
    upstashLimiters.set(limit, cached);
  }
  return cached;
}

/** Durable when Upstash is configured; in-memory otherwise/fallback. */
export async function allowDurable(key: string, limit: number): Promise<boolean> {
  const limiter = await upstashLimiter(limit);
  if (limiter) {
    try {
      const result = await Promise.race([
        limiter.limit(key),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
      ]);
      if (result) return result.success;
    } catch {
      // fall through to memory
    }
  }
  return allowRequest(key, limit);
}

// Returns null when the request may proceed, or the legacy 429 JSON
// response (with Retry-After) when blocked. Unknown route keys pass,
// matching legacy.
export async function checkRateLimit(
  request: Request,
  routeKey: RateLimitRouteKey,
  identity?: string,
): Promise<Response | null> {
  const route = RATE_LIMITS.routes[routeKey];
  if (!route) return null;
  const key = `${routeKey}:${identity || clientIp(request)}`;
  if (await allowDurable(key, route.limit)) return null;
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
