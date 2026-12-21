// Jam song search — server-only. Provider keys live in Vercel env vars
// (YOUTUBE_API_KEY, SPOTIFY_CLIENT_ID/SECRET) and are
// never sent to the browser. Requests must come from a signed-in user so
// the provider quotas cannot be drained by anonymous traffic.
import { EXTERNAL_URLS, LISTENING } from "../scripts/config.js";

// Env var names per provider. Values are read through envValue() so
// a value pasted into Vercel with surrounding quotes or stray
// whitespace still works instead of failing upstream as a bare 502.
const PROVIDERS = {
  youtube: { label: "YouTube", envVars: ["YOUTUBE_API_KEY"] },
  spotify: { label: "Spotify", envVars: ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"] },
};

function envValue(name) {
  let value = String(process.env[name] ?? "").trim();
  if (value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
       (value.startsWith("'") && value.endsWith("'"))))
    value = value.slice(1, -1).trim();
  return value;
}

// Presence + shape check without ever logging a value: returns the
// names that are missing or malformed (whitespace inside, or a
// length no real provider credential has — e.g. a truncated paste
// or the wrong dashboard field copied in).
function credentialProblems(provider) {
  const missing = [], malformed = [];
  for (const name of PROVIDERS[provider].envVars) {
    const value = envValue(name);
    if (!value) missing.push(name);
    else if (/\s/.test(value) ||
        value.length < LISTENING.searchCredentialMinLength ||
        value.length > LISTENING.searchCredentialMaxLength)
      malformed.push(name);
  }
  return { missing, malformed };
}

const cache = new Map();
const rateBuckets = new Map();
let spotifyToken = null;
let spotifyTokenRequest = null;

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

// Only a short machine-readable upstream code is kept (Spotify:
// invalid_client / invalid_grant; YouTube: quotaExceeded, keyInvalid,
// ...). Raw bodies/messages are never logged or returned: they can
// echo request details and are not needed to diagnose the failure.
function upstreamCode(data) {
  const raw = typeof data?.error === "string" ? data.error
    : data?.error?.errors?.[0]?.reason ?? data?.error?.status ?? null;
  const code = String(raw ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48);
  return code || null;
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
      error.upstreamCode = upstreamCode(data);
      throw error;
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError") error.code = "timeout";
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function requireUser(request) {
  const token = String(request.headers.authorization || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const anonKey = envValue("SUPABASE_ANON_KEY");
  if (!anonKey) return null;
  const supabaseUrl = envValue("SUPABASE_URL") || EXTERNAL_URLS.supabaseUrl;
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
  if (rateBuckets.size > LISTENING.searchRateMaxBuckets) rateBuckets.clear();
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
  const key = envValue("YOUTUBE_API_KEY");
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
  const clientId = envValue("SPOTIFY_CLIENT_ID");
  // Cache is keyed to the client id it was minted for, so a warm
  // instance never reuses a token from a previous credential pair.
  if (spotifyToken && spotifyToken.forId === clientId &&
      spotifyToken.expiresAt > Date.now()) return spotifyToken.value;
  // Concurrent searches share one token request instead of racing
  // several (search-as-you-type makes bursts normal).
  spotifyTokenRequest ??= (async () => {
    const basic = Buffer.from(
      `${clientId}:${envValue("SPOTIFY_CLIENT_SECRET")}`).toString("base64");
    let data;
    try {
      data = await fetchJson(EXTERNAL_URLS.spotifyAccountsApi, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ grant_type: "client_credentials" }),
      });
    } catch (error) {
      error.stage = "token";
      throw error;
    }
    if (!data?.access_token) {
      const error = new Error("Spotify token response had no access_token.");
      error.stage = "token";
      error.upstreamCode = "no_access_token";
      throw error;
    }
    spotifyToken = {
      value: data.access_token,
      forId: clientId,
      // Refresh early so a search never rides an expiring token.
      expiresAt: Date.now() + Math.max(0,
        (Number(data.expires_in) || 3600) * 1000 - LISTENING.searchTokenEarlyRefreshMs),
    };
    return spotifyToken.value;
  })().finally(() => { spotifyTokenRequest = null; });
  return spotifyTokenRequest;
}

async function searchSpotify(query) {
  const search = new URLSearchParams({
    q: query, type: "track",
    limit: String(LISTENING.searchMaxResults),
    market: LISTENING.searchMarket,
  });
  const run = async () => fetchJson(`${EXTERNAL_URLS.spotifyApi}/search?${search}`, {
    headers: { Authorization: `Bearer ${await getSpotifyToken()}` },
  });
  let data;
  try {
    data = await run();
  } catch (error) {
    // A cached token can be revoked/expire early: drop it and retry
    // exactly once with a fresh one instead of failing the search.
    if (error.status !== 401 || error.stage === "token") {
      error.stage ??= "search";
      throw error;
    }
    spotifyToken = null;
    try {
      data = await run();
    } catch (retryError) {
      retryError.stage ??= "search";
      throw retryError;
    }
  }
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
    const problems = credentialProblems(provider);
    if (problems.missing.length || problems.malformed.length) {
      // Names only, never values: this log line is the diagnosis.
      console.error(`Jam ${provider} search misconfigured:`,
        problems.missing.length ? `missing ${problems.missing.join(", ")}` : "",
        problems.malformed.length ? `malformed ${problems.malformed.join(", ")}` : "");
      return respond(response, 503, {
        code: problems.missing.length ? "not_configured" : "misconfigured",
        provider,
        error: problems.missing.length
          ? `${meta.label} search is not set up yet. Paste a link below instead.`
          : `${meta.label} search is misconfigured on the server. Paste a link below instead.`,
      });
    }
    if (!envValue("SUPABASE_ANON_KEY")) {
      console.error(`Jam ${provider} search misconfigured: missing SUPABASE_ANON_KEY`);
      return respond(response, 503, {
        code: "misconfigured",
        provider,
        error: `${meta.label} search is misconfigured on the server. Paste a link below instead.`,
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
      // One structured log line (stage/status/upstream code only —
      // never the query, headers or any credential) and a distinct
      // client code per failure class, so "Spotify returns 502" is
      // diagnosable from the response alone.
      console.error(`Jam ${provider} search failed:`,
        `stage=${error.stage ?? "search"}`,
        `status=${error.status ?? "none"}`,
        `upstream=${error.upstreamCode ?? error.code ?? error.name ?? "unknown"}`);
      const credentialsRejected =
        error.upstreamCode === "invalid_client" ||
        error.upstreamCode === "keyInvalid" ||
        (error.stage === "token" && (error.status === 400 || error.status === 401));
      if (credentialsRejected)
        return respond(response, 503, {
          code: "credentials_rejected",
          provider,
          error: `${meta.label} search is misconfigured on the server. Paste a link below instead.`,
        });
      if (error.code === "timeout")
        return respond(response, 504, {
          code: "upstream_timeout",
          provider,
          error: `${meta.label} search timed out. Try again, or paste a link below.`,
        });
      if (error.status === 429)
        return respond(response, 429, {
          code: "upstream_rate_limited",
          provider,
          error: `${meta.label} search is rate-limited right now. Wait a minute, or paste a link below.`,
        });
      return respond(response, 502, {
        code: "upstream_error",
        provider,
        error: `${meta.label} search is unavailable right now. Paste a link below instead.`,
      });
    }
  };
}
