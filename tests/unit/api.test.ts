// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// API route/env/rate-limit tests. No network, no real secrets:
// fetch is stubbed and env values are obvious fakes. Modules are
// re-imported per test so rate-limit buckets and env snapshots
// never leak between cases.

const FAKE_ENV: Record<string, string> = {
  SUPABASE_URL: "https://fake-project.supabase.co",
  SUPABASE_ANON_KEY: "fake-anon-key-1234567890",
  SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-key-1234567890",
  VAPID_PUBLIC_KEY: "fake-vapid-public-key-1234567890",
  VAPID_PRIVATE_KEY: "fake-vapid-private-key-1234567890",
  VAPID_SUBJECT: "mailto:fake@example.com",
  YOUTUBE_API_KEY: "fake-youtube-key-1234567890",
  FIREBASE_LAUNDRY_API_KEY: "fake-firebase-laundry-key-1234",
  FIREBASE_GRADES_API_KEY: "fake-firebase-grades-key-12345",
};

const MANAGED_NAMES = [...Object.keys(FAKE_ENV), "DATABASE_URL", "SENTRY_DSN"];

function setEnv(values: Record<string, string | undefined>): void {
  for (const name of MANAGED_NAMES) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
}

beforeEach(() => {
  vi.resetModules();
  setEnv(FAKE_ENV);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setEnv({});
});

describe("env require helper", () => {
  it("returns the trimmed/unquoted value when set", async () => {
    process.env.SUPABASE_URL = '  "https://fake-project.supabase.co"  ';
    const { requireServerEnv, hasServerEnv } = await import("@/lib/env");
    expect(requireServerEnv("SUPABASE_URL")).toBe("https://fake-project.supabase.co");
    expect(hasServerEnv("SUPABASE_URL")).toBe(true);
  });

  it("throws a typed 503 error naming only the variable when missing", async () => {
    delete process.env.YOUTUBE_API_KEY;
    const { requireServerEnv, hasServerEnv, MissingServerEnvError } = await import("@/lib/env");
    expect(hasServerEnv("YOUTUBE_API_KEY")).toBe(false);
    try {
      requireServerEnv("YOUTUBE_API_KEY");
      expect.unreachable("requireServerEnv should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(MissingServerEnvError);
      const missing = error as InstanceType<typeof MissingServerEnvError>;
      expect(missing.status).toBe(503);
      expect(missing.code).toBe("not_configured");
      expect(missing.envName).toBe("YOUTUBE_API_KEY");
      expect(missing.message).not.toContain("fake-");
    }
  });

  it("envProblems separates missing from malformed without values", async () => {
    delete process.env.YOUTUBE_API_KEY;
    process.env.FIREBASE_GRADES_API_KEY = "has space in it";
    const { envProblems } = await import("@/lib/env");
    expect(envProblems(["YOUTUBE_API_KEY", "FIREBASE_GRADES_API_KEY", "SUPABASE_URL"])).toEqual({
      missing: ["YOUTUBE_API_KEY"],
      malformed: ["FIREBASE_GRADES_API_KEY"],
    });
  });
});

describe("rate limit", () => {
  it("pure limiter allows up to the limit per window, then blocks", async () => {
    const { createRateLimiter } = await import("@/lib/server/rate-limit");
    const allow = createRateLimiter({ windowMs: 60_000, maxBuckets: 100 });
    const now = 1_000_000;
    expect(allow("k", 2, now)).toBe(true);
    expect(allow("k", 2, now + 1)).toBe(true);
    expect(allow("k", 2, now + 2)).toBe(false);
    // A different key has its own bucket.
    expect(allow("other", 2, now + 2)).toBe(true);
    // After the window slides past, the key is allowed again.
    expect(allow("k", 2, now + 60_001)).toBe(true);
  });

  it("checkRateLimit returns the legacy 429 shape with headers", async () => {
    const { checkRateLimit } = await import("@/lib/server/rate-limit");
    const request = new Request("https://example.com/api/site-config", {
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    // firebaseData limit is 120/minute (scripts/config.js).
    for (let i = 0; i < 120; i++) {
      expect(await checkRateLimit(request, "firebaseData")).toBeNull();
    }
    const blocked = await checkRateLimit(request, "firebaseData");
    expect(blocked).not.toBeNull();
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Retry-After")).toBe("60");
    expect(blocked?.headers.get("X-RateLimit-Limit")).toBe("120");
    expect(blocked?.headers.get("Cache-Control")).toBe("no-store, private");
    await expect(blocked?.json()).resolves.toEqual({
      error: "Too many requests. Wait a minute and try again.",
      code: "rate_limited",
    });
  });
});

describe("GET /api/site-config", () => {
  it("returns only the public config shape, never secrets", async () => {
    const { GET } = await import("@/app/api/site-config/route");
    const response = await GET(new Request("https://example.com/api/site-config"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=3600, stale-while-revalidate=86400");
    const body = await response.json();
    expect(body).toEqual({
      supabaseUrl: FAKE_ENV.SUPABASE_URL,
      supabaseAnonKey: FAKE_ENV.SUPABASE_ANON_KEY,
      vapidPublicKey: FAKE_ENV.VAPID_PUBLIC_KEY,
      vapidSubject: FAKE_ENV.VAPID_SUBJECT,
    });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(FAKE_ENV.SUPABASE_SERVICE_ROLE_KEY);
    expect(serialized).not.toContain(FAKE_ENV.VAPID_PRIVATE_KEY);
  });

  it("fails loud with legacy 503 when a required var is missing", async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    const { GET } = await import("@/app/api/site-config/route");
    const response = await GET(new Request("https://example.com/api/site-config"));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "Not configured" });
  });

  it("rejects non-GET with 405 and cross-origin with 403", async () => {
    const { POST, GET } = await import("@/app/api/site-config/route");
    const post = await POST(new Request("https://example.com/api/site-config", { method: "POST" }));
    expect(post.status).toBe(405);
    expect(post.headers.get("Allow")).toBe("GET");
    const crossOrigin = await GET(
      new Request("https://example.com/api/site-config", {
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(crossOrigin.status).toBe(403);
  });
});

describe("GET /api/firebase-data", () => {
  it("rejects an unknown app with 400 and never calls upstream", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/firebase-data/route");
    for (const url of [
      "https://example.com/api/firebase-data",
      "https://example.com/api/firebase-data?app=evil",
      "https://example.com/api/firebase-data?app=../laundry",
    ]) {
      const response = await GET(new Request(url));
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "Unknown app" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("503s when the app key is not configured", async () => {
    delete process.env.FIREBASE_LAUNDRY_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/firebase-data/route");
    const response = await GET(new Request("https://example.com/api/firebase-data?app=laundry"));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "Not configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies laundry data with legacy cache headers and no key in the response", async () => {
    const fetchMock = vi.fn(async (_url: unknown) =>
      Response.json({
        fields: { readyThrough: { integerValue: "42" } },
        updateTime: "2026-12-31T00:00:00Z",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/firebase-data/route");
    const response = await GET(new Request("https://example.com/api/firebase-data?app=laundry"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=10, stale-while-revalidate=30");
    const body = await response.json();
    expect(body).toEqual({ readyThrough: 42, updatedAt: "2026-12-31T00:00:00Z" });
    expect(JSON.stringify(body)).not.toContain(FAKE_ENV.FIREBASE_LAUNDRY_API_KEY);
    // The key goes only to Firestore, server-side.
    const upstreamUrl = String(fetchMock.mock.calls[0][0]);
    expect(upstreamUrl).toContain("projects/laundry-lnm/");
    expect(upstreamUrl).toContain(`key=${FAKE_ENV.FIREBASE_LAUNDRY_API_KEY}`);
  });

  it("maps grade summaries and the latest updatedAt", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          documents: [
            {
              name: "projects/grades-f9f5e/databases/(default)/documents/summaries/sem1",
              fields: {
                A: { integerValue: "10" },
                B: { doubleValue: 5.5 },
                updatedAt: { timestampValue: "2026-12-30T00:00:00Z" },
              },
            },
            {
              name: "projects/grades-f9f5e/databases/(default)/documents/summaries/sem2",
              fields: {
                A: { integerValue: "3" },
                updatedAt: { timestampValue: "2026-12-31T00:00:00Z" },
              },
            },
          ],
        }),
      ),
    );
    const { GET } = await import("@/app/api/firebase-data/route");
    const response = await GET(new Request("https://example.com/api/firebase-data?app=grades"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      summaries: { sem1: { A: 10, B: 5.5 }, sem2: { A: 3 } },
      updatedAt: "2026-12-31T00:00:00Z",
    });
  });
});

describe("/api/firebase-config", () => {
  it("returns 410 Gone for every method and never a key", async () => {
    const route = await import("@/app/api/firebase-config/route");
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) {
      const response = route[method]();
      expect(response.status).toBe(410);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const body = await response.json();
      expect(body).toEqual({ error: "Gone" });
      expect(JSON.stringify(body)).not.toContain("fake-");
    }
  });
});
