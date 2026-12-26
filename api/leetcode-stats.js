import { EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";

// Single: ?username=x -> { solved, rating }
// Batch:  ?usernames=a,b,c -> { results: [{ username, solved, rating } | { username, error }] }
// Batch fans out to LeetCode in parallel server-side so the leaderboard
// makes ONE request no matter how many people are on it.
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
  if (String(request.query?.contests || "") === "1") {
    try {
      const contests = await fetchContests();
      response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
      return response.status(200).json({ contests });
    } catch {
      return response.status(502).json({ error: "LeetCode contests are temporarily unavailable" });
    }
  }
  const batch = String(request.query?.usernames || "").trim();
  if (batch) {
    const usernames = [...new Set(batch.split(",").map((name) => name.trim()).filter(Boolean))];
    if (!usernames.length || usernames.length > LIMITS.leetcodeBatchMax || usernames.some((name) => !/^[\w.-]{1,40}$/.test(name))) {
      return response.status(400).json({ error: "Invalid usernames" });
    }
    const results = await Promise.all(usernames.map(async (username) => {
      try {
        const stats = await fetchStats(username);
        return stats ? { username, ...stats } : { username, error: "not_found" };
      } catch {
        return { username, error: "unavailable" };
      }
    }));
    response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
    return response.status(200).json({ results });
  }
  const username = String(request.query?.username || "").trim();
  if (!/^[\w.-]{1,40}$/.test(username)) return response.status(400).json({ error: "Invalid username" });
  try {
    const stats = await fetchStats(username);
    if (!stats) {
      response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
      return response.status(404).json({ error: "LeetCode profile not found" });
    }
    response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
    return response.status(200).json(stats);
  } catch (error) {
    if (error?.status === 429) response.setHeader("Retry-After", error.retryAfter || "60");
    return response.status(502).json({ error: "LeetCode profile is temporarily unavailable" });
  }
}

async function fetchStats(username) {
  const upstream = await fetch(EXTERNAL_URLS.leetcodeGraphql, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "TheDayBoard/1.0" },
    signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs),
    body: JSON.stringify({ query: "query userPublicProfile($username: String!) { matchedUser(username: $username) { submitStats { acSubmissionNum { difficulty count } } } userContestRanking(username: $username) { rating globalRanking } }", variables: { username } }),
  });
  if (!upstream.ok) {
    const error = new Error("LeetCode profile is temporarily unavailable");
    error.status = upstream.status;
    error.retryAfter = upstream.headers.get("retry-after");
    throw error;
  }
  const json = await upstream.json();
  const user = json?.data?.matchedUser;
  if (!user && json?.errors?.length) throw new Error("LeetCode profile is temporarily unavailable");
  if (!user) return null;
  const solved = Array.isArray(user.submitStats?.acSubmissionNum) ? user.submitStats.acSubmissionNum : [];
  return { solved: Number(solved.find(row => row?.difficulty === "All")?.count || 0), rating: Number(userContestRating(json.data.userContestRanking?.rating)) || null };
}

function userContestRating(value) { return value == null ? null : Math.round(Number(value)); }

async function fetchContests() {
  const upstream = await fetch(EXTERNAL_URLS.leetcodeGraphql, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "TheDayBoard/1.0" },
    signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs),
    body: JSON.stringify({ query: "{ allContests { title titleSlug startTime duration } }" }),
  });
  if (!upstream.ok) throw new Error("LeetCode contests are temporarily unavailable");
  const json = await upstream.json();
  const now = Math.floor(Date.now() / 1000);
  return (Array.isArray(json?.data?.allContests) ? json.data.allContests : [])
    .filter((c) => Number(c?.startTime) > now - 3 * 60 * 60)
    .sort((a, b) => a.startTime - b.startTime)
    .map((c) => ({ title: String(c.title || ""), titleSlug: String(c.titleSlug || ""),
      startTime: Number(c.startTime), duration: Number(c.duration) || null }))
    .filter((c) => c.title && c.startTime);
}
