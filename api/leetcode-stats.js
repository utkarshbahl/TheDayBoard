import { EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";
export default async function handler(request, response) {
  response.setHeader("Access-Control-Allow-Origin", "*");
  const username = String(request.query?.username || "").trim();
  if (!/^[\w.-]{1,40}$/.test(username)) return response.status(400).json({ error: "Invalid username" });
  try {
    const upstream = await fetch(EXTERNAL_URLS.leetcodeGraphql, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "TheDayBoard/1.0" },
      signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs),
      body: JSON.stringify({ query: "query userPublicProfile($username: String!) { matchedUser(username: $username) { submitStats { acSubmissionNum { difficulty count } } } userContestRanking(username: $username) { rating globalRanking } }", variables: { username } }),
    });
    if (!upstream.ok) return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
    const json = await upstream.json();
    const user = json?.data?.matchedUser;
    if (!user) return response.status(404).json({ error: "LeetCode profile not found" });
    const solved = user.submitStats?.acSubmissionNum || [];
    response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
    return response.status(200).json({ solved: Number(solved.find(row => row.difficulty === "All")?.count || 0), rating: Number(userContestRating(json.data.userContestRanking?.rating)) || null });
  } catch {
    return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
  }
}

function userContestRating(value) { return value == null ? null : Math.round(Number(value)); }
