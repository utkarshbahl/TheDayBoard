import { CODING, EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";
import { checkRateLimit } from "./_rate-limit.js";
// ?handle=x -> { solved } exact profile "problems solved for all time",
// parsed server-side (primary + mirror, CF 403s some hosts); client
// falls back to API distinct count. Never hardcode the number.
export default async function handler(request, response) {
  if (request.method !== "GET") { response.setHeader("Allow", "GET"); return response.status(405).json({ error: "Method not allowed" }); }
  if (!checkRateLimit(request, response, "codeforcesStats")) return;
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); } catch { return response.status(403).json({ error: "Forbidden" }); } }
  const handle = String(request.query?.handle || "").trim();
  if (!/^[\w.-]{1,40}$/.test(handle)) return response.status(400).json({ error: "Invalid handle" });
  let match = null;
  for (const base of EXTERNAL_URLS.codeforcesProfileMirrors) {
    try {
      const upstream = await fetch(`${base}${encodeURIComponent(handle)}`, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs),
      });
      if (!upstream.ok) continue;
      const html = await upstream.text();
      // Exact profile number: "N problems solved for all time".
      // Number and words sit in separate elements, so strip tags
      // first or the count is missed and a derived count is shown.
      const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ");
      match = text.match(/([\d,]+)\s*problems?\s+solved for all time/i)
        || text.match(/([\d,]+)\s*problems?\s+solved/i);
      if (match) break;
    } catch { /* try next mirror */ }
  }
  if (!match) {
    // Profile pages 403 from some hosts (KR01 showed a dash). Fall
    // back to distinct OK problems from the public API, fetched
    // server-side so browser rate limits cannot blank the count.
    try {
      const solved = new Set();
      for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
        const upstream = await fetch(`${EXTERNAL_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`, {
          headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs * 3),
        });
        if (!upstream.ok) throw new Error("upstream");
        const page = await upstream.json();
        if (page.status !== "OK" || !Array.isArray(page.result)) throw new Error("upstream");
        for (const item of page.result) {
          if (item.verdict !== "OK") continue;
          const problem = item.problem || {};
          solved.add(`${problem.contestId ?? item.contestId ?? ""}:${problem.index || problem.name || ""}`);
        }
        if (page.result.length < CODING.codeforcesStatusPageSize) break;
        await new Promise((resolve) => setTimeout(resolve, CODING.codeforcesStatusGapMs));
      }
      if (solved.size) {
        response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
        return response.status(200).json({ solved: solved.size });
      }
    } catch { /* unavailable below */ }
    return response.status(502).json({ error: "unavailable" });
  }
  response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
  return response.status(200).json({ solved: Number(match[1].replace(/,/g, "")) });
}
