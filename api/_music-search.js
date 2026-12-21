// Jam song search — server-only. Provider keys live in Vercel env vars
// (YOUTUBE_API_KEY, SPOTIFY_CLIENT_ID/SECRET) and are
// never sent to the browser. Requests must come from a signed-in user so
// the provider quotas cannot be drained by anonymous traffic.
import { EXTERNAL_URLS, LISTENING } from "../scripts/config.js";

const PROVIDERS = {
  youtube: { label: "YouTube", configured: () => Boolean(process.env.YOUTUBE_API_KEY) },
  spotify: {
    label: "Spotify",
    configured: () => Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET),
  },
};

const cache = new Map();
const rateBuckets = new Map();
let spotifyToken = null;

function respond(response, status, body) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store, private");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(body));
}

function sameOrigin(request) {
  const origin = request.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== request.headers.host) return false; }
    catch { return false; }
  }
  const site = request.headers["sec-fetch-site"];
  return !site || site === "same-origin" || site === "none";
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LISTENING.searchTimeoutMs);
  try {
    const upstream = await fetch(url, { ...options, signal: controller.signal });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const error = new Error(`Upstream search failed (${upstream.status}).`);
      error.status = upstream.status;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function requireUser(request) {
  const token = String(request.headers.authorization || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!anonKey) return null;
  const supabaseUrl = process.env.SUPABASE_URL || EXTERNAL_URLS.supabaseUrl;
  try {
    const data = await fetchJson(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    });
    return data?.id ? data : null;
  } catch {
    return null;
  }
}

function rateLimited(key) {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) ?? []).filter((t) => now - t < LISTENING.searchRateWindowMs);
  bucket.push(now);
  rateBuckets.set(key, bucket);
  return bucket.length > LISTENING.searchRateLimit;
}

function cached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > LISTENING.searchCacheMs) { cache.delete(key); return null; }
  return hit.results;
}

function storeCache(key, results) {
  if (cache.size >= LISTENING.searchCacheMaxEntries) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), results });
}

function httpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}

function isoDurationSeconds(value) {
  const match = String(value || "").match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const [d, h, m, s] = match.slice(1).map((part) => Number(part ?? 0));
  return d * 86400 + h * 3600 + m * 60 + s;
}

// Re-rank YouTube candidates so the original/official, most-viewed
// upload wins over lyrics, slowed/reverb and shorts re-uploads.
// All weights/terms are central (LISTENING.searchRank in config.js).
function rankYouTube(query, candidates) {
  const rank = LISTENING.searchRank;
  const queryText = query.toLowerCase();
  const tokens = [...new Set(queryText.split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !rank.stopWords.includes(token)))];
  const maxViews = Math.max(1, ...candidates.map((c) => c.views));
  const viewScale = Math.log10(maxViews + 1);
  for (const candidate of candidates) {
    const title = candidate.title.toLowerCase();
    const channel = candidate.subtitle.toLowerCase();
    let score = (1 - candidate.relevanceIndex / Math.max(1, candidates.length))
      * rank.relevanceWeight;
    score += (Math.log10(candidate.views + 1) / viewScale) * rank.viewWeight;
    if (tokens.length) {
      const haystack = `${title} ${channel}`;
      score += (tokens.filter((token) => haystack.includes(token)).length / tokens.length)
        * rank.titleMatchWeight;
    }
    if (rank.officialTerms.some((term) => title.includes(term))
      || rank.officialChannelTerms.some((term) => channel.includes(term)))
      score += rank.officialWeight;
    if (channel.endsWith(rank.topicChannelSuffix)) score += rank.topicChannelWeight;
    if (candidate.categoryId === rank.musicCategoryId) score += rank.musicCategoryWeight;
    let penalty = 0;
    for (const term of rank.penaltyTerms) {
      if (title.includes(term) && !queryText.includes(term)) penalty += rank.penaltyWeight;
    }
    score -= Math.min(penalty, rank.penaltyCap);
    if (candidate.durationSeconds != null && candidate.durationSeconds < rank.shortSeconds)
      score -= rank.shortPenalty;
    if (candidate.durationSeconds != null && candidate.durationSeconds > rank.longSeconds)
      score -= rank.longPenalty;
    candidate.score = score;
  }
  return candidates.sort((a, b) => b.score - a.score || a.relevanceIndex - b.relevanceIndex);
}

async function searchYouTube(query) {
  const key = process.env.YOUTUBE_API_KEY;
  const search = new URLSearchParams({
    part: "snippet", type: "video", q: query,
    // Wider candidate pool + campus region/language: relevance from
    // the server's region buried Indian originals under re-uploads.
    maxResults: String(LISTENING.searchCandidateResults),
    regionCode: LISTENING.searchMarket,
    relevanceLanguage: LISTENING.searchRelevanceLanguage,
    safeSearch: "moderate", videoEmbeddable: "true", key,
  });
  const found = await fetchJson(`${EXTERNAL_URLS.youtubeDataApi}/search?${search}`);
  const ids = [...new Set((found.items ?? []).map((item) => item.id?.videoId).filter(Boolean))];
  if (!ids.length) return [];
  const details = new URLSearchParams({
    part: "snippet,contentDetails,status,statistics", id: ids.join(","), key,
  });
  const videos = await fetchJson(`${EXTERNAL_URLS.youtubeDataApi}/videos?${details}`);
  // videos.list does not return items in search order, so restore
  // each video's relevance position before ranking by views.
  const relevance = new Map(ids.map((id, index) => [id, index]));
  const candidates = (videos.items ?? [])
    .filter((video) => video.status?.embeddable !== false)
    .map((video) => ({
      provider: "youtube",
      id: video.id,
      title: video.snippet?.title ?? "Untitled",
      subtitle: video.snippet?.channelTitle ?? "YouTube",
      durationSeconds: isoDurationSeconds(video.contentDetails?.duration),
      thumbnail: httpsUrl(video.snippet?.thumbnails?.medium?.url
        ?? video.snippet?.thumbnails?.default?.url),
      url: `${EXTERNAL_URLS.youtubeWatch}${encodeURIComponent(video.id)}`,
      views: Number(video.statistics?.viewCount ?? 0) || 0,
      categoryId: video.snippet?.categoryId ?? null,
      relevanceIndex: relevance.get(video.id) ?? ids.length,
    }));
  return rankYouTube(query, candidates)
    .slice(0, LISTENING.searchMaxResults)
    .map(({ views, categoryId, relevanceIndex, score, ...result }) => result);
}

async function getSpotifyToken() {
  if (spotifyToken && spotifyToken.expiresAt > Date.now()) return spotifyToken.value;
  const basic = Buffer.from(
    `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString("base64");
  const data = await fetchJson(EXTERNAL_URLS.spotifyAccountsApi, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
  });
  spotifyToken = {
    value: data.access_token,
    // Refresh a minute early so a search never rides an expiring token.
    expiresAt: Date.now() + Math.max(0, (data.expires_in ?? 3600) - 60) * 1000,
  };
  return spotifyToken.value;
}

async function searchSpotify(query) {
  const token = await getSpotifyToken();
  const search = new URLSearchParams({
    q: query, type: "track",
    limit: String(LISTENING.searchMaxResults),
    market: LISTENING.searchMarket,
  });
  const data = await fetchJson(`${EXTERNAL_URLS.spotifyApi}/search?${search}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return (data.tracks?.items ?? []).map((track) => ({
    provider: "spotify",
    id: track.id,
    title: track.name ?? "Untitled",
    subtitle: (track.artists ?? []).map((artist) => artist.name).filter(Boolean).join(", ") || "Spotify",
    durationSeconds: track.duration_ms ? Math.round(track.duration_ms / 1000) : null,
    thumbnail: httpsUrl(track.album?.images?.[1]?.url ?? track.album?.images?.[0]?.url),
    url: httpsUrl(track.external_urls?.spotify),
  })).filter((result) => result.url);
}


const SEARCHERS = { youtube: searchYouTube, spotify: searchSpotify };

export function musicSearchHandler(provider) {
  return async function handler(request, response) {
    if (!sameOrigin(request))
      return respond(response, 403, { error: "Search from TheDayBoard." });
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      return respond(response, 405, { error: "Method not allowed." });
    }
    const meta = PROVIDERS[provider];
    if (!meta.configured()) {
      return respond(response, 503, {
        code: "not_configured",
        provider,
        error: `${meta.label} search is not set up yet. Paste a link below instead.`,
      });
    }
    const query = String(request.query?.q || "").trim().slice(0, LISTENING.searchMaxLength);
    if (query.length < LISTENING.searchMinLength)
      return respond(response, 400, { error: "Type at least 2 characters to search." });

    const user = await requireUser(request);
    if (!user)
      return respond(response, 401, { error: "Sign in again to search songs." });
    if (rateLimited(user.id))
      return respond(response, 429, { error: "Too many searches. Wait a minute and try again." });

    const cacheKey = `${provider}:${query.toLowerCase()}`;
    const hit = cached(cacheKey);
    if (hit) return respond(response, 200, { provider, results: hit });

    try {
      const results = await SEARCHERS[provider](query);
      storeCache(cacheKey, results);
      return respond(response, 200, { provider, results });
    } catch (error) {
      console.error(`Jam ${provider} search failed.`, error.status ?? error.name);
      return respond(response, 502, {
        error: `${meta.label} search is unavailable right now. Paste a link below instead.`,
      });
    }
  };
}
