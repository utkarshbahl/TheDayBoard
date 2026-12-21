import { EXTERNAL_URLS } from "../scripts/config.js";

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== request.headers.host) return false;
    } catch {
      return false;
    }
  }
  const site = request.headers["sec-fetch-site"];
  return !site || site === "same-origin" || site === "none";
}

export default async function handler(request, response) {
  if (!sameOrigin(request)) {
    return response.status(403).json({ error: "Cross-origin requests are not allowed" });
  }
  if (request.headers.origin) {
    response.setHeader("Access-Control-Allow-Origin", request.headers.origin);
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
  const username = String(request.query?.username || "").trim();
  if (!/^[\w.-]{1,40}$/.test(username)) return response.status(400).json({ error: "Invalid username" });
  try {
    const upstream = await fetch(EXTERNAL_URLS.leetcodeGraphql, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "TheDayBoard/1.0" },
      body: JSON.stringify({ query: "query userPublicProfile($username: String!) { matchedUser(username: $username) { submitStats { acSubmissionNum { difficulty count } } } userContestRanking(username: $username) { rating globalRanking } }", variables: { username } }),
    });
    if (!upstream.ok) return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
    const json = await upstream.json();
    const user = json?.data?.matchedUser;
    if (!user) return response.status(404).json({ error: "LeetCode profile not found" });
    const solved = user.submitStats?.acSubmissionNum || [];
    return response.status(200).json({ solved: Number(solved.find(row => row.difficulty === "All")?.count || 0), rating: Number(userContestRating(json.data.userContestRanking?.rating)) || null });
  } catch {
    return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
  }
}

function userContestRating(value) { return value == null ? null : Math.round(Number(value)); }
