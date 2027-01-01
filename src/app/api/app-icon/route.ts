import { APP_ICONS } from "@/lib/server/app-icons";
import { methodNotAllowed } from "@/lib/server/http";
import { checkRateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
// No force-dynamic: legacy ETag/Cache-Control handling below is the
// contract (immutable only for version-pinned URLs).

async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed("GET, HEAD");
  }
  const limited = await checkRateLimit(request, "appIcon");
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const requested = Number(params.get("size"));
  const size = [180, 192, 512].includes(requested) ? requested : 512;
  const png = APP_ICONS[size];
  const etag = `"app-icon-${size}-${png.length}"`;
  // Immutable only when the caller pinned a version (?v=...): the
  // old unversioned URL was cached immutable for a year on phones,
  // so the new logo never appeared on fresh home-screen installs.
  const cacheControl = params.get("v")
    ? "public, max-age=31536000, immutable"
    : "public, max-age=0, must-revalidate";
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, "Cache-Control": cacheControl },
    });
  }
  return new Response(request.method === "HEAD" ? null : (png as BodyInit), {
    status: 200,
    headers: {
      ETag: etag,
      "Cache-Control": cacheControl,
      "Content-Type": "image/png",
      "Content-Length": String(png.length),
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
