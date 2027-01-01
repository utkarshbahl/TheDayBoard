// Server-side constants mirrored from scripts/config.js (the legacy
// central config the api/ routes imported). Values are copied
// verbatim; when the migration gets a shared TS config module these
// should be re-exported from there instead of duplicated. Only the
// entries the API routes use live here.

export const RATE_LIMITS = {
  windowMs: 60 * 1000,
  maxBuckets: 5000,
  routes: {
    codeforcesStats: { limit: 60 },
    codeforcesProblems: { limit: 60 },
    appIcon: { limit: 240 },
    musicSearchIp: { limit: 120 },
    pushStatus: { limit: 120 },
    pushSubscribe: { limit: 30 },
    pushMessage: { limit: 60 },
    pushLaundry: { limit: 30 },
    pushBroadcast: { limit: 10 },
    firebaseData: { limit: 120 },
  },
} as const;

export type RateLimitRouteKey = keyof typeof RATE_LIMITS.routes;

export const FIREBASE = {
  laundry: { projectId: "laundry-lnm" },
  grades: { projectId: "grades-f9f5e" },
} as const;

export const EXTERNAL_URLS = {
  // Profile-page HTML mirrors tried in order by codeforces-stats when
  // scraping solved counts. codeforces.com = official; codeforces.me
  // and m1.codeforces.com = official mirrors. The two workers.dev
  // entries are unofficial third-party proxies (unknown operator,
  // could serve altered HTML) — recommend removing both and keeping
  // the three official hosts; not removed yet, needs owner OK since
  // they were added as fallbacks when official hosts blocked scraping.
  codeforcesProfileMirrors: [
    "https://codeforces.com/profile/",
    "https://codeforces.me/profile/",
    "https://m1.codeforces.com/profile/",
    "https://nt.rbtree.workers.dev/profile/",
    "https://cf.m27.workers.dev/profile/",
  ],
  codeforcesApi: "https://codeforces.com/api/",
  youtubeDataApi: "https://www.googleapis.com/youtube/v3",
  youtubeWatch: "https://www.youtube.com/watch?v=",
} as const;

export const TIMEOUTS = {
  codingUpstreamMs: 8000,
} as const;

export const CODING = {
  codeforcesStatusGapMs: 2100,
  codeforcesStatusPageSize: 1000,
} as const;

export const LIMITS = {
  codingCacheSeconds: 60,
  codingStaleSeconds: 120,
} as const;

export const PUSH = {
  maxLaundryToken: 999999,
  settingKey: "push_notifications_enabled",
  maxEndpointLength: 2048,
  maxKeyLength: 512,
  maxTitleLength: 80,
  maxBodyLength: 200,
  maxUrlLength: 300,
  pageSize: 1000,
  sendConcurrency: 50,
  ttlSeconds: { laundry: 12 * 60 * 60, announcement: 24 * 60 * 60 },
  urgency: { laundry: "high", announcement: "normal" },
  endpointHosts: ["fcm.googleapis.com", "push.apple.com", "push.services.mozilla.com"],
  endpointHostSuffixes: [".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com"],
} as const;

// Jam/YouTube search entries from LISTENING in scripts/config.js.
export const MUSIC_SEARCH = {
  label: "YouTube",
  searchMinLength: 2,
  searchMaxLength: 100,
  searchMaxResults: 8,
  searchMarket: "IN",
  searchCandidateResults: 25,
  searchRelevanceLanguage: "en",
  searchRank: {
    relevanceWeight: 30,
    viewWeight: 40,
    titleMatchWeight: 15,
    officialWeight: 18,
    topicChannelWeight: 14,
    musicCategoryWeight: 6,
    musicCategoryId: "10",
    officialTerms: ["official music video", "official video", "official audio", "official song", "official"],
    officialChannelTerms: ["vevo", "official"],
    topicChannelSuffix: "- topic",
    penaltyTerms: [
      "lyrics",
      "lyrical",
      "slowed",
      "reverb",
      "sped up",
      "nightcore",
      "8d audio",
      "bass boosted",
      "remix",
      "cover",
      "karaoke",
      "instrumental",
      "whatsapp status",
      "status video",
      "ringtone",
      "mashup",
    ],
    penaltyWeight: 12,
    penaltyCap: 30,
    shortSeconds: 90,
    shortPenalty: 25,
    longSeconds: 15 * 60,
    longPenalty: 8,
    stopWords: ["official", "video", "audio", "song", "music", "full", "hd", "4k", "the"],
  },
  searchTimeoutMs: 4000,
  searchCacheMs: 5 * 60 * 1000,
  searchCacheMaxEntries: 100,
  searchRateLimit: 60,
  searchRateWindowMs: 60 * 1000,
  searchRateMaxBuckets: 1000,
} as const;
