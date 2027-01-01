import { CODING, EXTERNAL_URLS, LIMITS, TIMEOUTS } from "@/lib/server/constants";
import { errorResponse, jsonResponse, methodNotAllowed, originMatchesHost } from "@/lib/server/http";
import { checkRateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
// No force-dynamic: legacy sets s-maxage/stale-while-revalidate.

// ?handle=x -> { solved, source } where source is "profile" for the
// exact profile "problems solved for all time" total (parsed
// server-side; primary + mirror, CF 403s some hosts) or "derived"
// for the distinct-OK API count. The source travels with the
// number so a derived count is never presented as exact. Solved=0
// is a real answer in both cases. Never hardcode the number.
async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed("GET");
  const limited = await checkRateLimit(request, "codeforcesStats");
  if (limited) return limited;
  if (!originMatchesHost(request)) return errorResponse("Forbidden", 403);
  const handle = String(new URL(request.url).searchParams.get("handle") || "").trim();
  if (!/^[\w.-]{1,40}$/.test(handle)) return errorResponse("Invalid handle", 400);
  const cacheHeaders = {
    "Cache-Control": `s-maxage=${LIMITS.codingCacheSeconds}, stale-while-revalidate=${LIMITS.codingStaleSeconds}`,
  };
  let match: RegExpMatchArray | null = null;
  for (const base of EXTERNAL_URLS.codeforcesProfileMirrors) {
    try {
      const upstream = await fetch(`${base}${encodeURIComponent(handle)}`, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(TIMEOUTS.codingUpstreamMs),
      });
      if (!upstream.ok) continue;
      const html = await upstream.text();
      // Exact profile number: "N problems solved for all time".
      // Number and words sit in separate elements, so strip tags
      // first or the count is missed and a derived count is shown.
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ");
      match =
        text.match(/([\d,]+)\s*problems?\s+solved for all time/i) ||
        text.match(/([\d,]+)\s*problems?\s+solved/i);
      if (match) break;
    } catch {
      /* try next mirror */
    }
  }
  if (!match) {
    // Profile pages 403 from some hosts. Fall back to distinct OK
    // problems from the public API, fetched server-side so browser
    // rate limits cannot blank the count.
    try {
      const solved = new Set<string>();
      for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
        const upstream = await fetch(
          `${EXTERNAL_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`,
          {
            headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
            signal: AbortSignal.timeout(TIMEOUTS.codingUpstreamMs * 3),
          },
        );
        if (!upstream.ok) throw new Error("upstream");
        const page = (await upstream.json()) as {
          status?: string;
          result?: Array<{
            verdict?: string;
            contestId?: number;
            problem?: { contestId?: number; index?: string; name?: string };
          }>;
        };
        if (page.status !== "OK" || !Array.isArray(page.result)) throw new Error("upstream");
        for (const item of page.result) {
          if (item.verdict !== "OK") continue;
          const problem = item.problem || {};
          solved.add(`${problem.contestId ?? item.contestId ?? ""}:${problem.index || problem.name || ""}`);
        }
        if (page.result.length < CODING.codeforcesStatusPageSize) break;
        await new Promise((resolve) => setTimeout(resolve, CODING.codeforcesStatusGapMs));
      }
      // A completed status scan with no OK verdicts is derived 0,
      // not "unavailable".
      return jsonResponse({ solved: solved.size, source: "derived" }, 200, cacheHeaders);
    } catch {
      /* unavailable below */
    }
    return errorResponse("unavailable", 502);
  }
  return jsonResponse({ solved: Number(match[1].replace(/,/g, "")), source: "profile" }, 200, cacheHeaders);
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
