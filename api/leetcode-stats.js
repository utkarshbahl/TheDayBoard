import { EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";
export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }
  const origin = request.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); }
    catch { return response.status(403).json({ error: "Forbidden" }); }
  }
  const username = String(request.query?.username || "").trim();
  if (!/^[\w.-]{1,40}$/.test(username)) return response.status(400).json({ error: "Invalid username" });
  try {
    const upstream = await fetch(EXTERNAL_URLS.leetcodeGraphql, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "TheDayBoard/1.0" },
      signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs),
      body: JSON.stringify({ query: "query userPublicProfile($username: String!) { matchedUser(username: $username) { submitStats { acSubmissionNum { difficulty count } } } userContestRanking(username: $username) { rating globalRanking } }", variables: { username } }),
    });
    if (!upstream.ok) {
      if (upstream.status === 429) response.setHeader("Retry-After", upstream.headers.get("retry-after") || "60");
      return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
    }
    const json = await upstream.json();
    const user = json?.data?.matchedUser;
    if (!user && json?.errors?.length) return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
    if (!user) {
      response.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
      return response.status(404).json({ error: "LeetCode profile not found" });
    }
    const solved = Array.isArray(user.submitStats?.acSubmissionNum) ? user.submitStats.acSubmissionNum : [];
    response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
    return response.status(200).json({ solved: Number(solved.find(row => row?.difficulty === "All")?.count || 0), rating: Number(userContestRating(json.data.userContestRanking?.rating)) || null });
  } catch {
    return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
  }
}

function userContestRating(value) { return value == null ? null : Math.round(Number(value)); }
