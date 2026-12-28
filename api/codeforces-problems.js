import { CODING, EXTERNAL_URLS, LIMITS, TIMEOUTS } from "../scripts/config.js";
import { checkRateLimit } from "./_rate-limit.js";

// Codeforces problem browser. The public API has no problem
// statements/descriptions, so each row links to the full problem.
// Server-side filtering keeps the 2MB+ problemset off phones and
// lets us space Codeforces calls (their ~1 request / 2s limit is
// what left KR01's solved count as a dash when the browser fired
// user.info and user.status back to back).
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function cf(path) {
  const upstream = await fetch(`${EXTERNAL_URLS.codeforcesApi}${path}`, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUTS.leetcodeUpstreamMs * 3),
  });
  if (!upstream.ok) throw new Error("upstream");
  const data = await upstream.json();
  if (data.status !== "OK") throw new Error("upstream");
  return data.result;
}
export default async function handler(request, response) {
  if (request.method !== "GET") { response.setHeader("Allow", "GET"); return response.status(405).json({ error: "Method not allowed" }); }
  if (!checkRateLimit(request, response, "codeforcesProblems")) return;
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); } catch { return response.status(403).json({ error: "Forbidden" }); } }
  const q = request.query || {};
  const handle = String(q.handle || "").trim();
  if (handle && !/^[\w.-]{1,40}$/.test(handle)) return response.status(400).json({ error: "Invalid handle" });
  const rating = Number(q.rating) || null;
  const tag = String(q.tag || "").trim().toLowerCase();
  const search = String(q.search || "").trim().toLowerCase();
  const sort = ["ratingAsc", "ratingDesc", "solved", "name"].includes(q.sort) ? q.sort : "ratingAsc";
  const showSolved = q.showSolved === "true";
  const offset = Math.max(0, Number(q.offset) || 0);
  const limit = Math.min(CODING.problems.pageSize, Math.max(1, Number(q.limit) || CODING.problems.pageSize));
  try {
    const solved = new Set();
    if (handle) {
      for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
        const page = await cf(`user.status?handle=${encodeURIComponent(handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`);
        for (const item of page) {
          if (item.verdict !== "OK") continue;
          const p = item.problem || {};
          solved.add(`${p.contestId ?? item.contestId ?? ""}:${p.index || ""}`);
        }
        if (page.length < CODING.codeforcesStatusPageSize) break;
        await pause(CODING.codeforcesStatusGapMs);
      }
      await pause(CODING.codeforcesStatusGapMs);
    }
    const set = await cf("problemset.problems");
    const stats = new Map((set.problemStatistics || []).map((s) => [`${s.contestId}:${s.index}`, s.solvedCount || 0]));
    const all = (set.problems || []).map((p) => ({
      contestId: p.contestId, index: p.index, name: p.name,
      rating: p.rating || null, tags: p.tags || [],
      solvedCount: stats.get(`${p.contestId}:${p.index}`) || 0,
      solved: solved.has(`${p.contestId}:${p.index}`),
    }));
    const tags = [...new Set(all.flatMap((p) => p.tags))].sort();
    const ratings = [...new Set(all.map((p) => p.rating).filter(Boolean))].sort((a, b) => a - b);
    let filtered = all.filter((p) =>
      (showSolved || !p.solved)
      && (!rating || p.rating === rating)
      && (!tag || p.tags.some((t) => t.toLowerCase() === tag))
      && (!search || p.name.toLowerCase().includes(search)
        || `${p.contestId}${p.index}`.toLowerCase().includes(search)));
    const byRating = (dir) => (a, b) =>
      dir * ((a.rating ?? Number.MAX_SAFE_INTEGER) - (b.rating ?? Number.MAX_SAFE_INTEGER))
      || b.solvedCount - a.solvedCount || a.name.localeCompare(b.name);
    filtered.sort(sort === "ratingDesc" ? byRating(-1)
      : sort === "solved" ? (a, b) => b.solvedCount - a.solvedCount || byRating(1)(a, b)
      : sort === "name" ? (a, b) => a.name.localeCompare(b.name)
      : byRating(1));
    response.setHeader("Cache-Control", `s-maxage=${LIMITS.leetcodeCacheSeconds}, stale-while-revalidate=${LIMITS.leetcodeStaleSeconds}`);
    return response.status(200).json({
      total: filtered.length, offset, limit, tags, ratings,
      solvedTotal: solved.size, handle: handle || null,
      problems: filtered.slice(offset, offset + limit),
    });
  } catch {
    return response.status(502).json({ error: "unavailable" });
  }
}
