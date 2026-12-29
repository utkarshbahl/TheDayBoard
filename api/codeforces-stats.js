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

  // ?handle=x&detail=1 -> every public Codeforces API field for
  // the leaderboard dropdown. Sequential calls respect the
  // 1-request-per-2-seconds API limit; CDN cache absorbs repeats.
  if (request.query?.detail) {
    const subOffset = Math.max(0, Number(request.query?.subOffset) || 0);
    const subLimit = Math.min(100, Math.max(1, Number(request.query?.subLimit) || CODING.dropdown.pageSize));
    const api = async (method, params) => {
      const upstream = await fetch(`${EXTERNAL_URLS.codeforcesApi}${method}?${params}`, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs * 3),
      });
      if (!upstream.ok) throw new Error("upstream");
      const page = await upstream.json();
      if (page.status !== "OK") throw new Error(page.comment || "upstream");
      return page.result;
    };
    const gap = () => new Promise((resolve) => setTimeout(resolve, CODING.codeforcesStatusGapMs));
    try {
      const users = await api("user.info", `handles=${encodeURIComponent(handle)}&checkHistoricHandles=true`);
      const user = users?.[0];
      if (!user) return response.status(404).json({ error: "Codeforces handle not found" });
      await gap();
      const submissions = [];
      for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
        const page = await api("user.status", `handle=${encodeURIComponent(user.handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`);
        submissions.push(...page);
        if (page.length < CODING.codeforcesStatusPageSize) break;
        await gap();
      }
      await gap();
      const ratingHistory = await api("user.rating", `handle=${encodeURIComponent(user.handle)}`).catch(() => []);
      const solvedProblems = new Map();
      let accepted = 0;
      for (const item of submissions) {
        if (item.verdict !== "OK") continue;
        accepted++;
        const problem = item.problem || {};
        const key = `${problem.problemsetName || ""}:${problem.contestId ?? item.contestId ?? ""}:${problem.index || problem.name || ""}`;
        if (!solvedProblems.has(key)) solvedProblems.set(key, problem);
      }
      const byRating = new Map(); const tagCounts = new Map();
      for (const problem of solvedProblems.values()) {
        const band = problem.rating ? String(Math.floor(problem.rating / 100) * 100) : "unrated";
        byRating.set(band, (byRating.get(band) || 0) + 1);
        for (const tag of problem.tags || []) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
      const changes = (ratingHistory || []).map((entry) => ({
        contestId: entry.contestId, contestName: entry.contestName,
        rank: entry.rank, oldRating: entry.oldRating, newRating: entry.newRating,
        at: entry.ratingUpdateTimeSeconds,
      }));
      const deltas = changes.map((entry) => entry.newRating - entry.oldRating);
      const slim = (item) => ({
        id: item.id, at: item.creationTimeSeconds, verdict: item.verdict || "",
        language: item.programmingLanguage || "", contestId: item.contestId ?? item.problem?.contestId ?? null,
        index: item.problem?.index || "", name: item.problem?.name || "",
        rating: item.problem?.rating ?? null, tags: item.problem?.tags || [],
        passedTests: item.passedTestCount ?? null, timeMs: item.timeConsumedMillis ?? null,
        memoryBytes: item.memoryConsumedBytes ?? null,
      });
      response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
      return response.status(200).json({
        user: {
          handle: user.handle, firstName: user.firstName || "", lastName: user.lastName || "",
          rank: user.rank || "", rating: user.rating ?? null,
          maxRank: user.maxRank || "", maxRating: user.maxRating ?? null,
          contribution: user.contribution ?? null, friendOfCount: user.friendOfCount ?? null,
          country: user.country || "", city: user.city || "", organization: user.organization || "",
          avatar: user.avatar || "", titlePhoto: user.titlePhoto || "",
          registeredAt: user.registrationTimeSeconds ?? null,
          lastOnlineAt: user.lastOnlineTimeSeconds ?? null,
        },
        solved: solvedProblems.size,
        submissionsTotal: submissions.length, accepted,
        acceptance: submissions.length ? Math.round(accepted / submissions.length * 1000) / 10 : null,
        lastSubmission: submissions.length ? slim(submissions[0]) : null,
        submissions: submissions.slice(subOffset, subOffset + subLimit).map(slim),
        submissionsOffset: subOffset,
        byRating: [...byRating.entries()].sort((a, b) =>
          (a[0] === "unrated" ? Infinity : Number(a[0])) - (b[0] === "unrated" ? Infinity : Number(b[0])))
          .map(([band, count]) => ({ band, count })),
        topTags: [...tagCounts.entries()].sort((a, b) => b[1] - a[1])
          .map(([tag, count]) => ({ tag, count })),
        contests: changes.length,
        bestPlace: changes.length ? Math.min(...changes.map((entry) => entry.rank)) : null,
        worstPlace: changes.length ? Math.max(...changes.map((entry) => entry.rank)) : null,
        biggestGain: deltas.length ? Math.max(...deltas) : null,
        biggestDrop: deltas.length ? Math.min(...deltas) : null,
        ratingHistory: changes.slice().reverse(),
      });
    } catch {
      return response.status(502).json({ error: "Codeforces info is unavailable right now. Try again in a minute." });
    }
  }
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
