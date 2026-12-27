import { EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";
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
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs),
      });
      if (!upstream.ok) continue;
      const html = await upstream.text();
      match = html.match(/([\d,]+)\s*problems?\s+solved/i) || html.match(/problems?\s+solved[^0-9]{0,40}([\d,]+)/i);
      if (match) break;
    } catch { /* try next mirror */ }
  }
  if (!match) return response.status(502).json({ error: "unavailable" });
  response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
  return response.status(200).json({ solved: Number(match[1].replace(/,/g, "")) });
}
