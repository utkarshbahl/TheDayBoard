import { envProblems, envValue } from "@/lib/env";
import { getOptionalUser } from "@/lib/server/auth";
import { EXTERNAL_URLS, MUSIC_SEARCH } from "@/lib/server/constants";
import { isSameOrigin, jsonResponse, methodNotAllowed } from "@/lib/server/http";
import { checkRateLimit, createRateLimiter } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Jam song search — server-only, YouTube only (port of
// api/_music-search.js). The API key lives in server env
// (YOUTUBE_API_KEY) and is never sent to the browser. Requests
// must come from a signed-in user so the quota cannot be drained
// by anonymous traffic.

const SEARCH_ENV_VARS = ["YOUTUBE_API_KEY"] as const;
const cache = new Map<string, { at: number; results: SearchResult[] }>();
const allowUserSearch = createRateLimiter({
  windowMs: MUSIC_SEARCH.searchRateWindowMs,
  maxBuckets: MUSIC_SEARCH.searchRateMaxBuckets,
});

interface SearchResult {
  provider: "youtube";
  id: string;
  title: string;
  subtitle: string;
  durationSeconds: number | null;
  thumbnail: string | null;
  url: string;
}

interface Candidate extends SearchResult {
  views: number;
  categoryId: string | null;
  relevanceIndex: number;
  score?: number;
}

class UpstreamError extends Error {
  status?: number;
  upstreamCode?: string | null;
  code?: string;
  stage?: string;
}

function respond(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return jsonResponse(body, status, {
    "Cache-Control": "no-store, private",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
}

// Only a short machine-readable upstream code is kept (YouTube:
// quotaExceeded, keyInvalid, ...). Raw bodies/messages are never
// logged or returned: they can echo request details and are not
// needed to diagnose the failure.
function upstreamCode(data: unknown): string | null {
  const record = data as {
    error?: string | { errors?: Array<{ reason?: string }>; status?: string };
  } | null;
  const raw =
    typeof record?.error === "string"
      ? record.error
      : (record?.error?.errors?.[0]?.reason ?? record?.error?.status ?? null);
  const code = String(raw ?? "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 48);
  return code || null;
}

async function fetchJson(url: string, options: RequestInit = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MUSIC_SEARCH.searchTimeoutMs);
  try {
    const upstream = await fetch(url, { ...options, signal: controller.signal });
    const data: unknown = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const error = new UpstreamError(`Upstream search failed (${upstream.status}).`);
      error.status = upstream.status;
      error.upstreamCode = upstreamCode(data);
      throw error;
    }
    return data;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      (error as UpstreamError).code = "timeout";
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function cached(key: string): SearchResult[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > MUSIC_SEARCH.searchCacheMs) {
    cache.delete(key);
    return null;
  }
  return hit.results;
}

function storeCache(key: string, results: SearchResult[]): void {
  if (cache.size >= MUSIC_SEARCH.searchCacheMaxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), results });
}

function httpsUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function isoDurationSeconds(value: unknown): number | null {
  const match = String(value || "").match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const [d, h, m, s] = match.slice(1).map((part) => Number(part ?? 0));
  return d * 86400 + h * 3600 + m * 60 + s;
}

// Re-rank YouTube candidates so the original/official, most-viewed
// upload wins over lyrics, slowed/reverb and shorts re-uploads.
// All weights/terms are central (MUSIC_SEARCH.searchRank).
function rankYouTube(query: string, candidates: Candidate[]): Candidate[] {
  const rank = MUSIC_SEARCH.searchRank;
  const queryText = query.toLowerCase();
  const tokens = [
    ...new Set(
      queryText
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length > 1 && !(rank.stopWords as readonly string[]).includes(token)),
    ),
  ];
  const maxViews = Math.max(1, ...candidates.map((c) => c.views));
  const viewScale = Math.log10(maxViews + 1);
  for (const candidate of candidates) {
    const title = candidate.title.toLowerCase();
    const channel = candidate.subtitle.toLowerCase();
    let score = (1 - candidate.relevanceIndex / Math.max(1, candidates.length)) * rank.relevanceWeight;
    score += (Math.log10(candidate.views + 1) / viewScale) * rank.viewWeight;
    if (tokens.length) {
      const haystack = `${title} ${channel}`;
      score +=
        (tokens.filter((token) => haystack.includes(token)).length / tokens.length) * rank.titleMatchWeight;
    }
    if (
      rank.officialTerms.some((term) => title.includes(term)) ||
      rank.officialChannelTerms.some((term) => channel.includes(term))
    ) {
      score += rank.officialWeight;
    }
    if (channel.endsWith(rank.topicChannelSuffix)) score += rank.topicChannelWeight;
    if (candidate.categoryId === rank.musicCategoryId) score += rank.musicCategoryWeight;
    let penalty = 0;
    for (const term of rank.penaltyTerms) {
      if (title.includes(term) && !queryText.includes(term)) penalty += rank.penaltyWeight;
    }
    score -= Math.min(penalty, rank.penaltyCap);
    if (candidate.durationSeconds != null && candidate.durationSeconds < rank.shortSeconds) {
      score -= rank.shortPenalty;
    }
    if (candidate.durationSeconds != null && candidate.durationSeconds > rank.longSeconds) {
      score -= rank.longPenalty;
    }
    candidate.score = score;
  }
  return candidates.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.relevanceIndex - b.relevanceIndex);
}

interface YouTubeSearchResponse {
  items?: Array<{ id?: { videoId?: string } }>;
}

interface YouTubeVideosResponse {
  items?: Array<{
    id: string;
    status?: { embeddable?: boolean };
    snippet?: {
      title?: string;
      channelTitle?: string;
      categoryId?: string;
      thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
    };
    contentDetails?: { duration?: string };
    statistics?: { viewCount?: string };
  }>;
}

async function searchYouTube(query: string): Promise<SearchResult[]> {
  const key = envValue("YOUTUBE_API_KEY");
  const search = new URLSearchParams({
    part: "snippet",
    type: "video",
    q: query,
    // Wider candidate pool + campus region/language: relevance from
    // the server's region buried Indian originals under re-uploads.
    maxResults: String(MUSIC_SEARCH.searchCandidateResults),
    regionCode: MUSIC_SEARCH.searchMarket,
    relevanceLanguage: MUSIC_SEARCH.searchRelevanceLanguage,
    safeSearch: "moderate",
    videoEmbeddable: "true",
    key,
  });
  const found = (await fetchJson(
    `${EXTERNAL_URLS.youtubeDataApi}/search?${search}`,
  )) as YouTubeSearchResponse;
  const ids = [...new Set((found.items ?? []).map((item) => item.id?.videoId).filter(Boolean))] as string[];
  if (!ids.length) return [];
  const details = new URLSearchParams({
    part: "snippet,contentDetails,status,statistics",
    id: ids.join(","),
    key,
  });
  const videos = (await fetchJson(
    `${EXTERNAL_URLS.youtubeDataApi}/videos?${details}`,
  )) as YouTubeVideosResponse;
  // videos.list does not return items in search order, so restore
  // each video's relevance position before ranking by views.
  const relevance = new Map(ids.map((id, index) => [id, index]));
  const candidates: Candidate[] = (videos.items ?? [])
    .filter((video) => video.status?.embeddable !== false)
    .map((video) => ({
      provider: "youtube" as const,
      id: video.id,
      title: video.snippet?.title ?? "Untitled",
      subtitle: video.snippet?.channelTitle ?? "YouTube",
      durationSeconds: isoDurationSeconds(video.contentDetails?.duration),
      thumbnail: httpsUrl(video.snippet?.thumbnails?.medium?.url ?? video.snippet?.thumbnails?.default?.url),
      url: `${EXTERNAL_URLS.youtubeWatch}${encodeURIComponent(video.id)}`,
      views: Number(video.statistics?.viewCount ?? 0) || 0,
      categoryId: video.snippet?.categoryId ?? null,
      relevanceIndex: relevance.get(video.id) ?? ids.length,
    }));
  return rankYouTube(query, candidates)
    .slice(0, MUSIC_SEARCH.searchMaxResults)
    .map((candidate) => ({
      provider: candidate.provider,
      id: candidate.id,
      title: candidate.title,
      subtitle: candidate.subtitle,
      durationSeconds: candidate.durationSeconds,
      thumbnail: candidate.thumbnail,
      url: candidate.url,
    }));
}

async function handler(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return respond(403, { error: "Search from TheDayBoard." });
  }
  if (request.method !== "GET") {
    return methodNotAllowed("GET", "Method not allowed.", {
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    });
  }
  const limited = await checkRateLimit(request, "musicSearchIp");
  if (limited) return limited;
  const problems = envProblems(SEARCH_ENV_VARS);
  if (problems.missing.length || problems.malformed.length) {
    // Names only, never values: this log line is the diagnosis.
    console.error(
      `Jam YouTube search misconfigured:`,
      problems.missing.length ? `missing ${problems.missing.join(", ")}` : "",
      problems.malformed.length ? `malformed ${problems.malformed.join(", ")}` : "",
    );
    return respond(503, {
      code: problems.missing.length ? "not_configured" : "misconfigured",
      provider: "youtube",
      error: problems.missing.length
        ? `${MUSIC_SEARCH.label} search is not set up yet. Paste a link in the same bar instead.`
        : `${MUSIC_SEARCH.label} search is misconfigured on the server. Paste a link in the same bar instead.`,
    });
  }
  if (!envValue("SUPABASE_ANON_KEY")) {
    console.error(`Jam YouTube search misconfigured: missing SUPABASE_ANON_KEY`);
    return respond(503, {
      code: "misconfigured",
      provider: "youtube",
      error: `${MUSIC_SEARCH.label} search is misconfigured on the server. Paste a link in the same bar instead.`,
    });
  }
  const query = String(new URL(request.url).searchParams.get("q") || "")
    .trim()
    .slice(0, MUSIC_SEARCH.searchMaxLength);
  if (query.length < MUSIC_SEARCH.searchMinLength) {
    return respond(400, { error: "Type at least 2 characters to search." });
  }

  const user = await getOptionalUser(request, fetchJson);
  if (!user) return respond(401, { error: "Sign in again to search songs." });
  const cacheKey = query.toLowerCase();
  const hit = cached(cacheKey);
  if (hit) return respond(200, { provider: "youtube", results: hit });
  if (!allowUserSearch(user.id, MUSIC_SEARCH.searchRateLimit)) {
    return respond(429, { error: "Too many searches. Wait a minute and try again." });
  }

  try {
    const results = await searchYouTube(query);
    storeCache(cacheKey, results);
    return respond(200, { provider: "youtube", results });
  } catch (error) {
    // One structured log line (stage/status/upstream code only —
    // never the query, headers or any credential) and a distinct
    // client code per failure class, so a bare 502 is diagnosable
    // from the response alone.
    const upstreamError = error as UpstreamError;
    console.error(
      `Jam YouTube search failed:`,
      `stage=${upstreamError.stage ?? "search"}`,
      `status=${upstreamError.status ?? "none"}`,
      `upstream=${upstreamError.upstreamCode ?? upstreamError.code ?? upstreamError.name ?? "unknown"}`,
    );
    if (
      upstreamError.upstreamCode &&
      ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"].includes(upstreamError.upstreamCode)
    ) {
      return respond(503, {
        code: "quota_exceeded",
        provider: "youtube",
        error: `${MUSIC_SEARCH.label} search has hit its daily limit. Paste a link in the same bar instead.`,
      });
    }
    if (upstreamError.upstreamCode === "keyInvalid") {
      return respond(503, {
        code: "credentials_rejected",
        provider: "youtube",
        error: `${MUSIC_SEARCH.label} search is misconfigured on the server. Paste a link in the same bar instead.`,
      });
    }
    if (upstreamError.code === "timeout") {
      return respond(504, {
        code: "upstream_timeout",
        provider: "youtube",
        error: `${MUSIC_SEARCH.label} search timed out. Try again, or paste a link in the same bar.`,
      });
    }
    if (upstreamError.status === 429) {
      return respond(429, {
        code: "upstream_rate_limited",
        provider: "youtube",
        error: `${MUSIC_SEARCH.label} search is rate-limited right now. Wait a minute, or paste a link in the same bar.`,
      });
    }
    return respond(502, {
      code: "upstream_error",
      provider: "youtube",
      error: `${MUSIC_SEARCH.label} search is unavailable right now. Paste a link in the same bar instead.`,
    });
  }
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
