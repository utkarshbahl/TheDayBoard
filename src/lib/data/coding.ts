// Coding leaderboard data (legacy coding-leaderboard.html +
// scripts/coding-leaderboard.js + CODING in scripts/config.js).
//
// Codeforces only. Profiles come from the coding_leaderboard_profiles
// RPC (only people who connected a Codeforces handle), ratings from
// ONE batched Codeforces user.info call, and solved counts from
// /api/codeforces-stats (the exact profile "problems solved for all
// time" total when Codeforces serves it). When that route cannot
// answer, the client falls back to counting distinct problems with
// an OK verdict in user.status and labels that number as derived —
// a solved count is never hardcoded or presented as exact when it
// was derived.
import { z } from "zod";
import { API_ROUTES, ROUTES } from "@/lib/config/routes";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

// Central names, ported from TABLES / RPCS / SITE_SETTING_KEYS /
// STORAGE_KEYS / EXTERNAL_URLS in legacy scripts/config.js.
export const CODING_RPCS = {
  leaderboardProfiles: "coding_leaderboard_profiles",
  recordCompare: "record_coding_compare",
  ensureMyUsername: "ensure_my_username",
} as const;
export const CODING_TABLES = { siteSettings: "site_settings" } as const;
export const CODING_SETTING_KEYS = { compareEnabled: "coding_compare_enabled" } as const;
export const CODING_STORAGE_KEYS = { statsCache: "dayboard-coding-stats-v844" } as const;
export const CODING_URLS = {
  codeforcesProfile: "https://codeforces.com/profile/",
  codeforcesApi: "https://codeforces.com/api/",
  codeforcesStatsApi: API_ROUTES.codeforcesStats,
  profilePage: ROUTES.profile,
} as const;

export const CODING = {
  // Live board: ratings + solved are fetched fresh on page open and
  // on Refresh. The cache only paints instantly while fresh values
  // load and dedupes repeat opens inside this short window, so
  // Codeforces is never hammered (legacy CODING values).
  statsCacheMs: 60 * 1000,
  solvedCacheMs: 60 * 1000,
  refreshMinGapMs: 15 * 1000,
  requestTimeoutMs: 8000,
  codeforcesStatusGapMs: 2100,
  codeforcesStatusPageSize: 1000,
  // Fetch page size only: the RPC pages through EVERY row, nothing
  // is capped for display (legacy LIMITS.fetchPageSize).
  fetchPageSize: 500,
  rankPadLength: 2,
  labels: {
    kicker: "CAMPUS CODING",
    title: "Coding leaderboard",
    subtitle: "Compare Codeforces stats.",
    addProfile: "Add your profile",
    editProfile: "Edit your profile",
    onBoard: "You're on the board",
    you: "You",
    loading: "Loading campus profiles…",
    updating: "Updating live coding stats…",
    justUpdated: "Live coding stats are already up to date.",
    refresh: "Refresh data",
    refreshing: "Refreshing…",
    ranked: "Ranked by campus percentile of Codeforces rating. Solved counts are shown for context.",
    solvedHonesty:
      "Solved is the Codeforces profile total when available; otherwise it counts distinct problems with an OK verdict and is marked “distinct OK”.",
    derivedSolved: "distinct OK",
    empty: "No coding profiles yet. Be the first to connect yours.",
    loadFailed: "Could not load the leaderboard. Try again.",
    refreshFailed: "Could not refresh. Showing the last loaded board.",
    tryAgain: "Try again",
    details: "Details",
    hideDetails: "Hide",
    unranked: "Unranked",
    unavailable: "Unavailable",
    unrated: "Unrated",
    student: "Student",
    campusRating: "Campus rating",
    codeforces: "Codeforces",
    cfSolved: "CF solved",
    rank: "Rank",
    studentColumn: "Student",
  },
  // Compare two people side by side by @username, reusing the live
  // board values (no extra fetching); only a count is recorded for
  // Admin. Admin can turn it off via coding_compare_enabled.
  compare: {
    labels: {
      button: "Compare",
      hide: "Hide compare",
      title: "Compare",
      pickFirst: "Pick @username",
      pickSecond: "Pick @username",
      firstLabel: "First @username",
      secondLabel: "Second @username",
      versus: "vs",
      clear: "Clear compare",
      loading: "Loading live stats…",
      noProfile: "No profile",
      pickBoth: "Pick two @usernames to compare side by side.",
      samePerson: "Pick two different @usernames to compare.",
    },
    rows: [
      { key: "campus", label: "Campus rating" },
      { key: "cfRating", label: "Codeforces rating" },
      { key: "cfSolved", label: "Codeforces solved" },
    ] as const,
  },
} as const;

export type CodingCompareKey = (typeof CODING.compare.rows)[number]["key"];

/** Where a solved count came from; "derived" is labelled in the UI. */
export type SolvedSource = "profile" | "derived";

export interface CodingProfile {
  userId: string;
  displayName: string;
  username: string | null;
  codeforcesHandle: string | null;
}

export interface CodingScore {
  cfRating: number | null;
  /** e.g. "expert · 1,540", "Unrated", "Unavailable"; null while loading. */
  cfLabel: string | null;
  cfSolved: number | null;
  solvedSource: SolvedSource | null;
}

export interface RankedCodingEntry {
  profile: CodingProfile;
  score: CodingScore;
  /** Campus percentile of Codeforces rating; null when unrated. */
  campus: number | null;
  rank: number;
}

const EMPTY_SCORE: CodingScore = { cfRating: null, cfLabel: null, cfSolved: null, solvedSource: null };

export function formatCodingNumber(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? "—" : value.toLocaleString("en-IN");
}

export function formatRank(rank: number): string {
  return String(rank).padStart(CODING.rankPadLength, "0");
}

/** Single-label identity: @username when assigned, else display name. */
export function codingIdentity(profile: CodingProfile): string {
  return profile.username ? `@${profile.username}` : profile.displayName || CODING.labels.student;
}

const profileRowSchema = z.object({
  user_id: z.string(),
  display_name: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  codeforces_handle: z.string().nullable().optional(),
});

/** Every board profile, paged through the RPC — never capped. */
export async function fetchCodingProfiles(): Promise<CodingProfile[]> {
  const supabase = await getSupabaseBrowserClient();
  const rows: unknown[] = [];
  for (let from = 0; ; from += CODING.fetchPageSize) {
    const { data, error } = await supabase
      .rpc(CODING_RPCS.leaderboardProfiles)
      .range(from, from + CODING.fetchPageSize - 1);
    if (error) throw new Error(error.message);
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < CODING.fetchPageSize) break;
  }
  return z
    .array(profileRowSchema)
    .parse(rows)
    .map((row) => ({
      userId: row.user_id,
      displayName: row.display_name?.trim() ?? "",
      username: row.username?.trim().replace(/^@+/, "").toLowerCase() || null,
      codeforcesHandle: row.codeforces_handle?.trim() || null,
    }));
}

/** Admin toggle: compare is on unless explicitly stored as "false". */
export async function fetchCodingCompareEnabled(): Promise<boolean> {
  const supabase = await getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from(CODING_TABLES.siteSettings)
    .select("value")
    .eq("key", CODING_SETTING_KEYS.compareEnabled)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value !== "false";
}

/**
 * The signed-in user's id (null when signed out), so the page can
 * tell whether they are already on the board. Also asks the DB to
 * auto-assign a @username, as legacy did — never prompts.
 */
export async function fetchOwnUserId(): Promise<string | null> {
  const supabase = await getSupabaseBrowserClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const userId = session?.user?.id ?? null;
  if (userId) {
    try {
      await supabase.rpc(CODING_RPCS.ensureMyUsername);
    } catch {
      // DB trigger/backfill still covers assignment (legacy username-gate).
    }
  }
  return userId;
}

/** Keep the own-user id current across sign-in/out. Returns cleanup. */
export function watchOwnUserId(onChange: (userId: string | null) => void): () => void {
  let unsubscribe: (() => void) | undefined;
  let cancelled = false;
  getSupabaseBrowserClient()
    .then((supabase) => {
      if (cancelled) return;
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((_event, session) => {
        onChange(session?.user?.id ?? null);
      });
      unsubscribe = () => subscription.unsubscribe();
    })
    .catch(() => {});
  return () => {
    cancelled = true;
    unsubscribe?.();
  };
}

/** Count-only compare recording for Admin, fire-and-forget. */
export function recordCodingCompare(): void {
  void getSupabaseBrowserClient()
    .then((supabase) => supabase.rpc(CODING_RPCS.recordCompare))
    .catch(() => {});
}

/**
 * Rank by campus percentile of Codeforces rating (legacy rankPeople):
 * ties share the average-rank percentile, a lone rated person sits at
 * 50, unrated people sort last as Unranked. Input order is kept
 * within equal scores.
 */
export function rankCodingProfiles(
  profiles: CodingProfile[],
  scores: ReadonlyMap<string, CodingScore>,
): RankedCodingEntry[] {
  const rated = profiles
    .map((profile) => ({ id: profile.userId, rating: scores.get(profile.userId)?.cfRating ?? null }))
    .filter(
      (entry): entry is { id: string; rating: number } =>
        entry.rating != null && Number.isFinite(entry.rating),
    )
    .sort((a, b) => b.rating - a.rating);
  const percentiles = new Map<string, number>();
  for (let first = 0; first < rated.length; ) {
    let last = first;
    while (last + 1 < rated.length && rated[last + 1].rating === rated[first].rating) last++;
    const averageRank = (first + last) / 2;
    const percentile =
      rated.length === 1 ? 50 : (100 * (rated.length - 1 - averageRank)) / (rated.length - 1);
    for (let index = first; index <= last; index++) percentiles.set(rated[index].id, percentile);
    first = last + 1;
  }
  const ranked = profiles
    .map((profile) => ({ profile, campus: percentiles.get(profile.userId) ?? null }))
    .sort((a, b) => {
      if (a.campus == null) return b.campus == null ? 0 : 1;
      if (b.campus == null) return -1;
      return b.campus - a.campus;
    });
  let rank = 0;
  return ranked.map((entry, index) => {
    if (index === 0 || entry.campus == null || entry.campus !== ranked[index - 1].campus) rank = index + 1;
    return {
      profile: entry.profile,
      score: scores.get(entry.profile.userId) ?? EMPTY_SCORE,
      campus: entry.campus,
      rank,
    };
  });
}

export function codingCompareValue(entry: RankedCodingEntry, key: CodingCompareKey): number | null {
  if (key === "campus") return entry.campus == null ? null : Number(entry.campus.toFixed(1));
  if (!entry.profile.codeforcesHandle) return null;
  return key === "cfRating" ? entry.score.cfRating : entry.score.cfSolved;
}

// --- Live stats: cache paint, batched ratings, staggered solved ---

interface CachedScore {
  at: number;
  data: CodingScore;
}
type StatsCache = Record<string, CachedScore>;

function readStatsCache(): StatsCache {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CODING_STORAGE_KEYS.statsCache) || "{}");
    if (!raw || typeof raw !== "object") return {};
    const cache: StatsCache = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as { at?: unknown; data?: Record<string, unknown> };
      if (typeof entry.at !== "number" || !entry.data) continue;
      cache[key] = {
        at: entry.at,
        data: {
          cfRating: typeof entry.data.cfRating === "number" ? entry.data.cfRating : null,
          cfLabel: typeof entry.data.cfLabel === "string" ? entry.data.cfLabel : null,
          // A cached number without a recorded source may be a
          // pre-labelling derived count: drop it rather than
          // present it as the exact profile total. It refetches.
          cfSolved:
            typeof entry.data.cfSolved === "number" &&
            (entry.data.solvedSource === "derived" || entry.data.solvedSource === "profile")
              ? entry.data.cfSolved
              : null,
          solvedSource:
            entry.data.solvedSource === "derived" || entry.data.solvedSource === "profile"
              ? entry.data.solvedSource
              : null,
        },
      };
    }
    return cache;
  } catch {
    return {};
  }
}

function writeStatsCache(cache: StatsCache): void {
  try {
    localStorage.setItem(CODING_STORAGE_KEYS.statsCache, JSON.stringify(cache));
  } catch {
    // Cache is best-effort (legacy behaviour).
  }
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(CODING.requestTimeoutMs);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(CODING.labels.unavailable);
  return response.json() as Promise<unknown>;
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

const cfInfoSchema = z.object({
  status: z.string(),
  result: z.array(
    z.object({
      handle: z.string(),
      rating: z.number().nullable().optional(),
      rank: z.string().nullable().optional(),
    }),
  ),
});

const cfStatsSchema = z.object({
  solved: z.number().int().min(0).nullable().optional(),
  source: z.enum(["profile", "derived"]).optional(),
});

const cfStatusSchema = z.object({
  status: z.string(),
  result: z.array(
    z.object({
      verdict: z.string().nullable().optional(),
      contestId: z.number().nullable().optional(),
      problem: z
        .object({
          contestId: z.number().nullable().optional(),
          index: z.string().nullable().optional(),
          name: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
});

/**
 * Solved count for one handle: the profile total via
 * /api/codeforces-stats first; if that cannot answer, distinct
 * problems with an OK verdict paged through ALL of user.status
 * (the newest page alone undercounts), marked as derived.
 */
async function fetchSolved(
  handle: string,
  signal?: AbortSignal,
): Promise<{ solved: number; source: SolvedSource } | null> {
  try {
    const exact = cfStatsSchema.parse(
      await fetchJson(`${CODING_URLS.codeforcesStatsApi}?handle=${encodeURIComponent(handle)}`, signal),
    );
    // Exact 0 is a real total; an unlabelled number is not trusted
    // as exact — fall through to the derived count instead.
    if (exact.solved != null && exact.source) return { solved: exact.solved, source: exact.source };
  } catch {
    // Fall through to the derived count below.
  }
  if (signal?.aborted) return null;
  try {
    const solved = new Set<string>();
    let scanned = false;
    for (let from = 1; ; from += CODING.codeforcesStatusPageSize) {
      const page = cfStatusSchema.parse(
        await fetchJson(
          `${CODING_URLS.codeforcesApi}user.status?handle=${encodeURIComponent(handle)}&from=${from}&count=${CODING.codeforcesStatusPageSize}`,
          signal,
        ),
      );
      if (page.status !== "OK") break;
      scanned = true;
      for (const item of page.result) {
        if (item.verdict !== "OK") continue;
        const problem = item.problem ?? {};
        solved.add(`${problem.contestId ?? item.contestId ?? ""}:${problem.index || problem.name || ""}`);
      }
      if (page.result.length < CODING.codeforcesStatusPageSize) break;
      await pause(CODING.codeforcesStatusGapMs, signal);
      if (signal?.aborted) return null;
    }
    // Derived 0 after a completed scan is honest; no scan, no number.
    return scanned ? { solved: solved.size, source: "derived" } : null;
  } catch {
    return null;
  }
}

export type CodingStatsPhase = "cache" | "ratings" | "solved" | "done";

/**
 * Load live scores progressively, exactly as legacy did: last known
 * stats paint instantly from cache, one batched user.info refreshes
 * every stale rating (ranking is possible from the "ratings" phase),
 * then solved counts stagger in the background (Codeforces allows
 * ~1 request/2s) so they never block ranking. `onUpdate` receives a
 * fresh map each time values change; content stays on screen.
 */
export async function loadCodingScores(
  profiles: CodingProfile[],
  options: {
    force?: boolean;
    signal?: AbortSignal;
    onUpdate: (scores: Map<string, CodingScore>, phase: CodingStatsPhase) => void;
  },
): Promise<Map<string, CodingScore>> {
  const { force = false, signal, onUpdate } = options;
  const cache = readStatsCache();
  const scores = new Map<string, CodingScore>();
  const fresh = (key: string) =>
    !force && cache[key] != null && Date.now() - cache[key].at < CODING.statsCacheMs;
  for (const profile of profiles) {
    const cached = profile.codeforcesHandle ? cache[`cf:${profile.codeforcesHandle}`]?.data : undefined;
    scores.set(profile.userId, cached ? { ...cached } : { ...EMPTY_SCORE });
  }
  onUpdate(new Map(scores), "cache");

  // Ratings: ONE batched Codeforces user.info for every stale handle.
  const stale = profiles.filter(
    (profile) => profile.codeforcesHandle && !fresh(`cf:${profile.codeforcesHandle}`),
  );
  if (stale.length && !signal?.aborted) {
    try {
      const handles = stale.map((profile) => encodeURIComponent(profile.codeforcesHandle ?? "")).join(";");
      const info = cfInfoSchema.parse(
        await fetchJson(`${CODING_URLS.codeforcesApi}user.info?handles=${handles}`, signal),
      );
      if (info.status !== "OK") throw new Error(CODING.labels.unavailable);
      const byHandle = new Map(info.result.map((user) => [user.handle.toLowerCase(), user]));
      for (const profile of stale) {
        const score = scores.get(profile.userId) ?? { ...EMPTY_SCORE };
        const user = byHandle.get((profile.codeforcesHandle ?? "").toLowerCase());
        if (!user) {
          score.cfLabel = CODING.labels.unavailable;
        } else {
          score.cfRating = user.rating != null && Number.isFinite(user.rating) ? user.rating : null;
          score.cfLabel = `${user.rank || CODING.labels.unrated}${
            score.cfRating != null ? ` · ${formatCodingNumber(score.cfRating)}` : ""
          }`;
        }
        scores.set(profile.userId, score);
      }
    } catch {
      if (!signal?.aborted) {
        for (const profile of stale) {
          const score = scores.get(profile.userId) ?? { ...EMPTY_SCORE };
          score.cfLabel = CODING.labels.unavailable;
          scores.set(profile.userId, score);
        }
      }
    }
  }
  onUpdate(new Map(scores), "ratings");

  // Solved counts are context only, so they never block ranking.
  const withHandle = profiles.filter((profile) => profile.codeforcesHandle);
  for (const [index, profile] of withHandle.entries()) {
    if (signal?.aborted) break;
    const handle = profile.codeforcesHandle ?? "";
    const cached = cache[`cf:${handle}`];
    if (!force && cached?.data.cfSolved != null && Date.now() - cached.at < CODING.solvedCacheMs) {
      // Do NOT re-save: renewing the timestamp made a stale solved
      // count immortal (legacy bug, kept fixed).
      continue;
    }
    const score = scores.get(profile.userId) ?? { ...EMPTY_SCORE };
    const result = await fetchSolved(handle, signal);
    if (result) {
      score.cfSolved = result.solved;
      score.solvedSource = result.source;
      scores.set(profile.userId, score);
      onUpdate(new Map(scores), "solved");
    }
    cache[`cf:${handle}`] = { at: Date.now(), data: { ...score } };
    writeStatsCache(cache);
    if (index < withHandle.length - 1) await pause(CODING.codeforcesStatusGapMs, signal);
  }
  onUpdate(new Map(scores), "done");
  return scores;
}

// --- Rating history graph (real Codeforces contest history only) ---
export interface RatingPoint {
  /** Epoch ms of the contest rating update. */
  at: number;
  rating: number;
  contest: string;
}

const cfRatingHistorySchema = z.object({
  status: z.string(),
  result: z.array(
    z.object({
      contestName: z.string().nullable().optional(),
      ratingUpdateTimeSeconds: z.number(),
      newRating: z.number(),
    }),
  ),
});

/**
 * Parse a Codeforces user.rating response. Only real contest
 * updates become points — no interpolation, no invented history;
 * anything malformed yields no points rather than a guessed line.
 */
export function parseRatingHistory(payload: unknown): RatingPoint[] {
  const parsed = cfRatingHistorySchema.safeParse(payload);
  if (!parsed.success || parsed.data.status !== "OK") return [];
  return parsed.data.result
    .filter((entry) => Number.isFinite(entry.newRating) && entry.ratingUpdateTimeSeconds > 0)
    .map((entry) => ({
      at: entry.ratingUpdateTimeSeconds * 1000,
      rating: entry.newRating,
      contest: entry.contestName ?? "",
    }))
    .sort((a, b) => a.at - b.at);
}

/** Merge two histories onto one time axis for a two-line chart. */
export function mergeRatingHistories(
  first: readonly RatingPoint[],
  second: readonly RatingPoint[],
): { at: number; first: number | null; second: number | null }[] {
  const times = [...new Set([...first, ...second].map((point) => point.at))].sort((a, b) => a - b);
  const atOrBefore = (points: readonly RatingPoint[], at: number): number | null => {
    let value: number | null = null;
    for (const point of points) {
      if (point.at > at) break;
      value = point.rating;
    }
    return value;
  };
  return times.map((at) => ({ at, first: atOrBefore(first, at), second: atOrBefore(second, at) }));
}

export async function fetchRatingHistory(handle: string): Promise<RatingPoint[]> {
  const payload: unknown = await fetchJson(
    `${CODING_URLS.codeforcesApi}user.rating?handle=${encodeURIComponent(handle)}`,
  );
  return parseRatingHistory(payload);
}
