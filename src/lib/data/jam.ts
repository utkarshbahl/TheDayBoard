"use client";

// Jam (legacy listen.html + scripts/listen.js + jam-multi-speaker.js;
// LISTENING / TABLES / RPCS / SITE_SETTING_KEYS / STORAGE_KEYS /
// EXTERNAL_URLS in scripts/config.js). Private code rooms only —
// there is no public-room listing and no recent-rooms list. Everyone
// in the room can add, reorder, vote, remove, play, pause, seek and
// skip; the host keeps end-room. Playback state lives on the
// listening_rooms row and syncs over Supabase realtime
// (postgres_changes), exactly as legacy; sync is automatic, there
// is no Sync button.
import type { SupabaseClient } from "@supabase/supabase-js";
import { API_ROUTES } from "@/lib/config/routes";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "@/lib/data/central-keys";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export const JAM_TABLES = {
  rooms: "listening_rooms",
  queue: "listening_queue",
  messages: "listening_messages",
  members: "listening_members",
  history: "listening_history",
  skipVotes: "listening_skip_votes",
  queueVotes: "listening_queue_votes",
  siteSettings: "site_settings",
  userProfiles: "user_profiles",
} as const;

export const JAM_RPCS = {
  createRoom: "create_listening_room",
  transferHost: "transfer_listening_host",
  ensureUsername: "ensure_my_username",
  queuePlayNext: "jam_queue_play_next",
  recordQueueAgain: "record_jam_queue_again",
  recordReplay: "record_jam_replay",
  recordSleepTimer: "record_jam_sleep_timer",
  recordLyricsUse: "record_jam_lyrics_use",
  recordMultiSpeakerUse: "record_jam_multi_speaker_use",
} as const;

export const JAM_SETTING_KEYS = {
  multiSpeaker: SITE_SETTING_KEYS.jamMultiSpeakerEnabled,
  lyrics: SITE_SETTING_KEYS.jamLyricsEnabled,
  queueVoting: SITE_SETTING_KEYS.jamQueueVotingEnabled,
  queueDrag: SITE_SETTING_KEYS.jamQueueDragEnabled,
  queueAgain: SITE_SETTING_KEYS.jamQueueAgainEnabled,
  replay: SITE_SETTING_KEYS.jamReplayEnabled,
  sleepTimer: SITE_SETTING_KEYS.jamSleepTimerEnabled,
  queuePlayNext: SITE_SETTING_KEYS.jamQueuePlayNextEnabled,
  qr: SITE_SETTING_KEYS.jamQrEnabled,
  miniPlayer: SITE_SETTING_KEYS.jamMiniPlayerEnabled,
} as const;

// Legacy session/local storage keys, kept identical so a room saved
// by the legacy tab auto-rejoins here (and vice versa).
export const JAM_STORAGE_KEYS = {
  room: STORAGE_KEYS.jamRoom,
  roomState: STORAGE_KEYS.jamRoomState,
  multiSpeaker: STORAGE_KEYS.jamMultiSpeaker,
} as const;

export const JAM_EXTERNAL = {
  youtubeIframeApi: "https://www.youtube.com/iframe_api",
  youtubeEmbed: "https://www.youtube.com/embed/",
  youtubeOembed: "https://www.youtube.com/oembed?format=json&url=",
  youtubeThumbnail: "https://i.ytimg.com/vi/",
} as const;

// LISTENING timings/limits from scripts/config.js, verbatim.
export const JAM = {
  codeLength: 6,
  roomExpiryMs: 60 * 60 * 1000,
  driftThresholdSeconds: 1.5,
  driftCheckMs: 4000,
  clockMs: 500,
  applyingMs: 800,
  playerSettleGraceMs: 15 * 1000,
  seekCooldownMs: 10 * 1000,
  playCommandCooldownMs: 10 * 1000,
  largeDriftSeconds: 8,
  playerErrorRetryMs: 10 * 1000,
  oembedTimeoutMs: 4000,
  authRetryAttempts: 3,
  authRetryMs: 1200,
  maxChatLength: 300,
  searchEndpoint: API_ROUTES.youtubeSearch,
  searchMinLength: 2,
  searchMaxLength: 100,
  searchDebounceMs: 300,
  searchClientTimeoutMs: 15 * 1000,
  memberHeartbeatMs: 10 * 1000,
  memberStaleMs: 35 * 1000,
  requeueFeedbackMs: 2000,
  copiedFeedbackMs: 2000,
  joinTimeoutMs: 10 * 1000,
  miniSnapshotMaxAgeMs: 10 * 60 * 1000,
  createTimeoutMs: 8 * 1000,
  createPollMs: 800,
  lobbyRefreshMs: 5000,
  hostTransferStaleMs: 5 * 60 * 1000,
  queueSortStep: 1000,
  sleepOptionsMinutes: [15, 30, 60],
  sleepGraceMs: 60 * 1000,
  autoplayRecoveryCooldownMs: 1000,
  touchPointerQuery: "(pointer: coarse)",
  lyrics: {
    searchApiUrl: "https://lrclib.net/api/search",
    getApiUrl: "https://lrclib.net/api/get",
    timeoutMs: 8000,
    cacheMaxEntries: 50,
  },
} as const;

export const JAM_COPY = {
  kicker: "JAM",
  title: "Jam",
  intro: "Play music together, synced for everyone in the room.",
  emptyText: "Nothing playing yet. Search for a song to play for everyone.",
  searchPlaceholder: "Search a song or paste a YouTube link",
  searchNote: "Tap a result to play it here, synced for everyone.",
  // Status is Playing/Paused only — never a provider suffix.
  playingLabel: "Playing",
  pausedLabel: "Paused",
  localPausedLabel: "Paused on this device",
  localPlayingLabel: "Playing on this device",
  qrLabel: "Show QR",
  qrHideLabel: "Hide QR",
  qrHint: "Scan to join this room",
  qrFailed: "QR could not load. Share the code instead.",
  sleepLabel: "Sleep timer",
  queue: {
    voteLabel: "Vote",
    playsNextLabel: "Top voted · plays next",
    dragLabel: "Drag to reorder",
    dragHint:
      "Drag songs to reorder. Vote for a song and the most-voted plays next, unless someone taps Play next — that song goes first and voting picks up again after it.",
    historyTitle: "Recently played",
    historyEmpty: "Nothing played yet.",
    againLabel: "Queue again",
    playNextLabel: "Play next",
    playNextActiveLabel: "Playing next ✓",
    designatedLabel: "Plays next",
  },
  replayLabel: "Play again",
  lyrics: {
    title: "Lyrics",
    showLabel: "Show lyrics",
    hideLabel: "Hide lyrics",
    loading: "Finding lyrics…",
    notFound: "Lyrics not found for this song yet.",
    plain: "Plain lyrics (no timing for this song).",
    source: "Lyrics via LRCLIB",
    unavailable: "Lyrics are currently unavailable.",
    instrumental: "Instrumental track.",
  },
} as const;

export interface JamRoom {
  code: string;
  host_id: string;
  host_name: string | null;
  provider: string | null;
  video_id: string | null;
  track_url: string | null;
  track_title: string | null;
  track_subtitle: string | null;
  track_thumbnail: string | null;
  track_duration_seconds: number | null;
  is_playing: boolean;
  position_seconds: number | null;
  state_updated_at: string;
  expires_at: string;
  created_at: string;
  sleep_timer_ends_at: string | null;
  sleep_timer_set_by: string | null;
  sleep_timer_set_by_name: string | null;
  sleep_timer_minutes: number | null;
}

export interface JamTrack {
  provider: string;
  videoId: string;
  url: string;
  title: string | null;
  subtitle: string | null;
  thumbnail: string | null;
  durationSeconds: number | null;
}

export interface JamQueueItem {
  id: string;
  room_code: string;
  added_by: string;
  added_by_name: string | null;
  provider: string;
  video_id: string;
  track_url: string;
  track_title: string | null;
  track_subtitle: string | null;
  track_thumbnail: string | null;
  duration_seconds: number | null;
  sort_order: number | null;
  created_at: string;
  play_next_at: string | null;
  play_next_by_name: string | null;
}

export interface JamHistoryItem {
  id: string;
  room_code: string;
  provider: string;
  video_id: string;
  track_url: string;
  track_title: string | null;
  track_subtitle: string | null;
  track_thumbnail: string | null;
  duration_seconds: number | null;
  played_at: string;
}

export interface JamMessage {
  id: string;
  room_code: string;
  sender_id: string;
  sender_name: string | null;
  body: string;
  created_at: string;
}

export interface JamMember {
  room_code: string;
  user_id: string;
  display_name: string | null;
  is_host: boolean;
  joined_at: string;
  last_seen_at: string;
}

export interface JamSkipVote {
  room_code: string;
  user_id: string;
  track_url: string;
}

export interface JamQueueVote {
  queue_id: string;
  room_code: string;
  user_id: string;
}

export interface JamSearchResult {
  provider: "youtube";
  id: string;
  title: string;
  subtitle: string;
  durationSeconds: number | null;
  thumbnail: string | null;
  url: string;
}

export interface JamFlags {
  multiSpeaker: boolean;
  lyrics: boolean;
  queueVoting: boolean;
  queueDrag: boolean;
  queueAgain: boolean;
  replay: boolean;
  sleepTimer: boolean;
  queuePlayNext: boolean;
  qr: boolean;
  miniPlayer: boolean;
}

export const JAM_FLAGS_ON: JamFlags = {
  multiSpeaker: true,
  lyrics: true,
  queueVoting: true,
  queueDrag: true,
  queueAgain: true,
  replay: true,
  sleepTimer: true,
  queuePlayNext: true,
  qr: true,
  miniPlayer: true,
};

// --- Pure helpers (legacy listen.js) -------------------------------

export function fmtTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtTotal(seconds: number): string {
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    : fmtTime(seconds);
}

/** Stored labels from old clients may hold display names; only @handles render. */
export function safeLabel(value: unknown): string {
  return typeof value === "string" && value.startsWith("@") ? value : "Listener";
}

export function parseYouTubeLink(raw: string): JamTrack | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  const valid = (id: string | null | undefined): id is string =>
    Boolean(id && /^[A-Za-z0-9_-]{6,32}$/.test(id));
  if (host === "youtube.com" || host === "music.youtube.com") {
    const pathId = url.pathname.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{6,32})/)?.[1];
    const id = url.searchParams.get("v") || pathId;
    if (valid(id))
      return {
        provider: "youtube",
        videoId: id,
        url: raw.trim(),
        title: null,
        subtitle: null,
        thumbnail: null,
        durationSeconds: null,
      };
  }
  if (host === "youtu.be" && url.pathname.length > 1) {
    const id = url.pathname.slice(1).split("/")[0];
    if (valid(id))
      return {
        provider: "youtube",
        videoId: id,
        url: raw.trim(),
        title: null,
        subtitle: null,
        thumbnail: null,
        durationSeconds: null,
      };
  }
  return null;
}

export function trackKeyOf(
  t:
    | {
        provider?: string | null;
        video_id?: string | null;
        videoId?: string | null;
        track_url?: string | null;
        url?: string | null;
      }
    | null
    | undefined,
): string {
  if (!t) return "";
  return `${t.provider ?? ""}|${t.video_id || t.videoId || ""}|${t.track_url || t.url || ""}`;
}

export function trackTitle(
  t: { track_title?: string | null; title?: string | null } | null | undefined,
): string {
  return t?.track_title || t?.title || "YouTube song";
}

export function trackSubtitle(
  t: { track_subtitle?: string | null; subtitle?: string | null } | null | undefined,
): string {
  return t?.track_subtitle || t?.subtitle || "YouTube";
}

export function trackThumb(
  t:
    | {
        track_thumbnail?: string | null;
        thumbnail?: string | null;
        video_id?: string | null;
        videoId?: string | null;
      }
    | null
    | undefined,
): string {
  if (!t) return "";
  const id = t.video_id || t.videoId;
  return (
    t.track_thumbnail || t.thumbnail || (id ? `${JAM_EXTERNAL.youtubeThumbnail}${id}/hqdefault.jpg` : "")
  );
}

/** Room playback position right now (legacy expectedPosition). */
export function expectedPosition(room: JamRoom | null): number {
  if (!room) return 0;
  const elapsed = room.is_playing
    ? Math.max(0, (Date.now() - new Date(room.state_updated_at).getTime()) / 1000)
    : 0;
  const pos = Math.max(0, (Number(room.position_seconds) || 0) + elapsed);
  return room.track_duration_seconds ? Math.min(pos, room.track_duration_seconds) : pos;
}

export function presentMembers(members: JamMember[]): JamMember[] {
  const seen = new Set<string>();
  return members.filter(
    (m) =>
      Date.now() - new Date(m.last_seen_at).getTime() < JAM.memberStaleMs &&
      !seen.has(m.user_id) &&
      Boolean(seen.add(m.user_id)),
  );
}

export function votesNeeded(members: JamMember[]): number {
  return Math.max(1, Math.floor(presentMembers(members).length / 2) + 1);
}

/**
 * Next song: a Play-next designation overrides voting for one song;
 * otherwise the most-voted queued song, queue order breaking ties.
 */
export function nextQueueItem(
  queue: JamQueueItem[],
  queueVotes: JamQueueVote[],
  flags: Pick<JamFlags, "queueVoting" | "queuePlayNext">,
): JamQueueItem | null {
  if (flags.queuePlayNext) {
    const designated = queue.find((item) => item.play_next_at);
    if (designated) return designated;
  }
  if (!flags.queueVoting || !queueVotes.length) return queue[0] ?? null;
  let best: JamQueueItem | null = null;
  let bestVotes = 0;
  for (const item of queue) {
    const votes = queueVotes.filter((v) => v.queue_id === item.id).length;
    if (votes > bestVotes) {
      best = item;
      bestVotes = votes;
    }
  }
  return best ?? queue[0] ?? null;
}

/** Per-item ETA label ("up next" / "in ~3:20"), legacy renderQueue math. */
export function queueEtas(
  room: JamRoom | null,
  queue: JamQueueItem[],
  nextItem: JamQueueItem | null,
  knownDurationSeconds: number,
): string[] {
  const remaining =
    room?.is_playing && knownDurationSeconds ? Math.max(0, knownDurationSeconds - expectedPosition(room)) : 0;
  let etaSeconds = remaining;
  let etaKnown = Boolean(remaining) || !room?.is_playing;
  return queue.map((item, index) => {
    const eta = etaKnown
      ? nextItem?.id === item.id && index === 0
        ? "up next"
        : `in ~${fmtTotal(Math.round(etaSeconds))}`
      : "";
    if (item.duration_seconds) etaSeconds += item.duration_seconds;
    else etaKnown = false;
    return eta;
  });
}

// --- Supabase access ------------------------------------------------

export type JamClient = SupabaseClient;

export function jamClient(): Promise<JamClient> {
  return getSupabaseBrowserClient();
}

/** No Jam await may hang the UI: every network call races a timeout. */
export function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number = JAM.joinTimeoutMs,
): Promise<T | { data: null; error: Error }> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<{ data: null; error: Error }>((resolve) =>
      setTimeout(() => resolve({ data: null, error: new Error("timeout") }), ms),
    ),
  ]);
}

interface QueryError {
  message: string;
  code?: string;
}

/** @username identity (auto-assigned; never prompted), legacy username-gate. */
export async function fetchIdentityHandle(supabase: JamClient, userId: string): Promise<string> {
  try {
    await withTimeout(supabase.rpc(JAM_RPCS.ensureUsername));
  } catch {
    // DB trigger/backfill still covers assignment.
  }
  const { data } = await withTimeout(
    supabase.from(JAM_TABLES.userProfiles).select("username").eq("id", userId).maybeSingle(),
  );
  const username = (data as { username?: string | null } | null)?.username;
  return username ? `@${String(username).replace(/^@+/, "")}` : "Listener";
}

/** Admin feature toggles: missing row means enabled (legacy rule). */
export async function fetchJamFlags(supabase: JamClient): Promise<JamFlags | null> {
  const keys = Object.values(JAM_SETTING_KEYS);
  const { data, error } = await withTimeout(
    supabase.from(JAM_TABLES.siteSettings).select("key, value").in("key", keys),
  );
  if (error || !data) return null; // keep last known / enabled fallback
  const values = new Map(
    (data as Array<{ key: string; value: unknown }>).map((row) => [row.key, String(row.value)]),
  );
  const on = (key: string) => values.get(key) !== "false";
  return {
    multiSpeaker: on(JAM_SETTING_KEYS.multiSpeaker),
    lyrics: on(JAM_SETTING_KEYS.lyrics),
    queueVoting: on(JAM_SETTING_KEYS.queueVoting),
    queueDrag: on(JAM_SETTING_KEYS.queueDrag),
    queueAgain: on(JAM_SETTING_KEYS.queueAgain),
    replay: on(JAM_SETTING_KEYS.replay),
    sleepTimer: on(JAM_SETTING_KEYS.sleepTimer),
    queuePlayNext: on(JAM_SETTING_KEYS.queuePlayNext),
    qr: on(JAM_SETTING_KEYS.qr),
    miniPlayer: on(JAM_SETTING_KEYS.miniPlayer),
  };
}

export async function fetchMyRoom(
  supabase: JamClient,
  userId: string,
): Promise<{ room: JamRoom | null; members: number } | null> {
  const { data, error } = await withTimeout(
    supabase
      .from(JAM_TABLES.rooms)
      .select("*")
      .eq("host_id", userId)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  if (error) return null; // transient failure must not hide a live room
  const room = (data as JamRoom | null) ?? null;
  let members = 0;
  if (room) {
    const { count } = (await withTimeout(
      supabase
        .from(JAM_TABLES.members)
        .select("user_id", { count: "exact", head: true })
        .eq("room_code", room.code)
        .gt("last_seen_at", new Date(Date.now() - JAM.memberStaleMs).toISOString()),
    )) as { count: number | null };
    members = Math.max(1, count ?? 0); // host always counts
  }
  return { room, members };
}

export async function fetchRoomByCode(
  supabase: JamClient,
  code: string,
): Promise<{ room: JamRoom | null; error: QueryError | null }> {
  const { data, error } = await withTimeout(
    supabase
      .from(JAM_TABLES.rooms)
      .select("*")
      .eq("code", code)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle(),
  );
  return { room: (data as JamRoom | null) ?? null, error: error as QueryError | null };
}

export async function fetchRoomRow(supabase: JamClient, code: string): Promise<JamRoom | null> {
  const { data, error } = await withTimeout(
    supabase.from(JAM_TABLES.rooms).select("*").eq("code", code).maybeSingle(),
  );
  if (error || !data) return null;
  return data as JamRoom;
}

/** Server enforces one active room per host, returns the existing one. */
export function createRoomRpc(
  supabase: JamClient,
  hostName: string,
): Promise<{ data: JamRoom | null; error: QueryError | null }> {
  return withTimeout(
    supabase.rpc(JAM_RPCS.createRoom, { p_host_name: hostName }),
    JAM.createTimeoutMs,
  ) as Promise<{ data: JamRoom | null; error: QueryError | null }>;
}

export async function heartbeatMember(
  supabase: JamClient,
  room: JamRoom,
  userId: string,
  handle: string,
): Promise<boolean> {
  const row = {
    room_code: room.code,
    user_id: userId,
    display_name: handle,
    is_host: room.host_id === userId,
    last_seen_at: new Date().toISOString(),
  };
  let { error } = await withTimeout(
    supabase.from(JAM_TABLES.members).upsert(row, { onConflict: "room_code,user_id" }),
  );
  if (error)
    ({ error } = await withTimeout(
      supabase.from(JAM_TABLES.members).upsert(row, { onConflict: "room_code,user_id" }),
    ));
  return !error;
}

export async function deleteMemberRow(supabase: JamClient, code: string, userId: string): Promise<void> {
  await withTimeout(supabase.from(JAM_TABLES.members).delete().eq("room_code", code).eq("user_id", userId));
}

export async function deleteRoom(supabase: JamClient, code: string): Promise<QueryError | null> {
  const { data, error } = await supabase.from(JAM_TABLES.rooms).delete().eq("code", code).select("code");
  if (error) return error as QueryError;
  // RLS-blocked delete = zero rows, no error: never report success.
  return Array.isArray(data) && data.length ? null : { message: "Room could not be ended." };
}

export type RoomPatch = Partial<
  Pick<
    JamRoom,
    | "provider"
    | "video_id"
    | "track_url"
    | "track_title"
    | "track_subtitle"
    | "track_thumbnail"
    | "track_duration_seconds"
    | "is_playing"
    | "position_seconds"
    | "sleep_timer_ends_at"
    | "sleep_timer_set_by"
    | "sleep_timer_set_by_name"
    | "sleep_timer_minutes"
  >
>;

/** Playback write: stamps state_updated_at + extends the 60-min expiry. */
export async function updateRoomState(
  supabase: JamClient,
  code: string,
  patch: RoomPatch,
): Promise<{ room: JamRoom | null; error: QueryError | null }> {
  const next = {
    ...patch,
    state_updated_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + JAM.roomExpiryMs).toISOString(),
  };
  const { data, error } = await supabase
    .from(JAM_TABLES.rooms)
    .update(next)
    .eq("code", code)
    .select()
    .single();
  return { room: (data as JamRoom | null) ?? null, error: error as QueryError | null };
}

/** Direct patch (sleep timer): must not touch state_updated_at/position. */
export async function updateRoomPatch(
  supabase: JamClient,
  code: string,
  patch: RoomPatch,
): Promise<{ room: JamRoom | null; error: QueryError | null }> {
  const { data, error } = await supabase
    .from(JAM_TABLES.rooms)
    .update(patch)
    .eq("code", code)
    .select()
    .single();
  return { room: (data as JamRoom | null) ?? null, error: error as QueryError | null };
}

export async function touchRoomActivity(supabase: JamClient, code: string): Promise<JamRoom | null> {
  const { data } = await supabase
    .from(JAM_TABLES.rooms)
    .update({ expires_at: new Date(Date.now() + JAM.roomExpiryMs).toISOString() })
    .eq("code", code)
    .select()
    .single();
  return (data as JamRoom | null) ?? null;
}

const FETCH_PAGE_SIZE = 500;

/** Page until a short page so no row is capped away (legacy fetchAllRows). */
async function fetchAllRows<T>(
  factory: (from: number, to: number) => PromiseLike<{ data: unknown; error: QueryError | null }>,
): Promise<T[] | null> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += FETCH_PAGE_SIZE) {
    const { data, error } = await withTimeout(factory(from, from + FETCH_PAGE_SIZE - 1));
    if (error || !Array.isArray(data)) return null;
    rows.push(...data);
    if (data.length < FETCH_PAGE_SIZE) return rows as T[];
  }
}

export function fetchQueue(supabase: JamClient, code: string): Promise<JamQueueItem[] | null> {
  return fetchAllRows<JamQueueItem>((from, to) =>
    supabase
      .from(JAM_TABLES.queue)
      .select("*")
      .eq("room_code", code)
      .order("sort_order")
      .order("created_at")
      .order("id")
      .range(from, to),
  );
}

export function fetchQueueVotes(supabase: JamClient, code: string): Promise<JamQueueVote[] | null> {
  return fetchAllRows<JamQueueVote>((from, to) =>
    supabase
      .from(JAM_TABLES.queueVotes)
      .select("*")
      .eq("room_code", code)
      .order("queue_id")
      .order("user_id")
      .range(from, to),
  );
}

export function fetchHistory(supabase: JamClient, code: string): Promise<JamHistoryItem[] | null> {
  return fetchAllRows<JamHistoryItem>((from, to) =>
    supabase
      .from(JAM_TABLES.history)
      .select("*")
      .eq("room_code", code)
      .order("played_at", { ascending: false })
      .range(from, to),
  );
}

export async function fetchMessages(supabase: JamClient, code: string): Promise<JamMessage[] | null> {
  const rows = await fetchAllRows<JamMessage>((from, to) =>
    supabase
      .from(JAM_TABLES.messages)
      .select("*")
      .eq("room_code", code)
      .order("created_at", { ascending: false })
      .range(from, to),
  );
  return rows ? [...rows].reverse() : null;
}

export function fetchMembers(supabase: JamClient, code: string): Promise<JamMember[] | null> {
  return fetchAllRows<JamMember>((from, to) =>
    supabase
      .from(JAM_TABLES.members)
      .select("*")
      .eq("room_code", code)
      .order("joined_at")
      .order("user_id")
      .range(from, to),
  );
}

export function fetchSkipVotes(
  supabase: JamClient,
  code: string,
  trackUrl: string | null,
): Promise<JamSkipVote[] | null> {
  return fetchAllRows<JamSkipVote>((from, to) =>
    supabase
      .from(JAM_TABLES.skipVotes)
      .select("*")
      .eq("room_code", code)
      .eq("track_url", trackUrl ?? "")
      .order("user_id")
      .range(from, to),
  );
}

export async function clearSkipVotes(supabase: JamClient, code: string): Promise<void> {
  await supabase.from(JAM_TABLES.skipVotes).delete().eq("room_code", code);
}

export async function insertQueueItem(
  supabase: JamClient,
  room: JamRoom,
  userId: string,
  handle: string,
  track: JamTrack,
  sortOrder: number,
): Promise<QueryError | null> {
  const { error } = await supabase.from(JAM_TABLES.queue).insert({
    room_code: room.code,
    added_by: userId,
    added_by_name: handle,
    provider: track.provider,
    video_id: track.videoId,
    track_url: track.url,
    track_title: track.title,
    track_subtitle: track.subtitle,
    track_thumbnail: track.thumbnail,
    duration_seconds: track.durationSeconds,
    sort_order: sortOrder,
  });
  return error as QueryError | null;
}

/**
 * Claim a queue row: delete().select() returns it only for the one
 * client that actually removed it, so two Next taps / ENDED events
 * cannot double-skip.
 */
export async function claimQueueItem(
  supabase: JamClient,
  id: string,
): Promise<{ claimed: boolean; error: QueryError | null }> {
  const { data, error } = await supabase.from(JAM_TABLES.queue).delete().eq("id", id).select();
  return {
    claimed: Array.isArray(data) && data.length > 0,
    error: error as QueryError | null,
  };
}

export async function deleteQueueItem(supabase: JamClient, id: string): Promise<QueryError | null> {
  const { error } = await supabase.from(JAM_TABLES.queue).delete().eq("id", id);
  return error as QueryError | null;
}

export async function clearQueueRows(supabase: JamClient, code: string): Promise<QueryError | null> {
  const { error } = await supabase.from(JAM_TABLES.queue).delete().eq("room_code", code);
  return error as QueryError | null;
}

export async function setQueueSortOrders(
  supabase: JamClient,
  order: Array<{ id: string; sortOrder: number }>,
): Promise<boolean> {
  const results = await Promise.all(
    order.map((item) =>
      supabase.from(JAM_TABLES.queue).update({ sort_order: item.sortOrder }).eq("id", item.id),
    ),
  );
  return results.every((r) => !r.error);
}

export async function toggleQueueVoteRow(
  supabase: JamClient,
  code: string,
  queueId: string,
  userId: string,
  mine: boolean,
): Promise<QueryError | null> {
  const { error } = mine
    ? await supabase.from(JAM_TABLES.queueVotes).delete().eq("queue_id", queueId).eq("user_id", userId)
    : await supabase
        .from(JAM_TABLES.queueVotes)
        .insert({ queue_id: queueId, room_code: code, user_id: userId });
  return error as QueryError | null;
}

export async function setQueuePlayNextRpc(supabase: JamClient, queueId: string): Promise<QueryError | null> {
  const { error } = await supabase.rpc(JAM_RPCS.queuePlayNext, { p_queue_id: queueId });
  return error as QueryError | null;
}

export async function toggleSkipVoteRow(
  supabase: JamClient,
  room: JamRoom,
  userId: string,
  mine: boolean,
): Promise<QueryError | null> {
  if (!room.track_url) return null;
  const { error } = mine
    ? await supabase.from(JAM_TABLES.skipVotes).delete().eq("room_code", room.code).eq("user_id", userId)
    : await supabase.from(JAM_TABLES.skipVotes).insert({
        room_code: room.code,
        user_id: userId,
        track_url: room.track_url,
      });
  return error as QueryError | null;
}

export async function sendChatMessage(
  supabase: JamClient,
  code: string,
  userId: string,
  handle: string,
  body: string,
): Promise<{ message: JamMessage | null; error: QueryError | null }> {
  const { data, error } = await supabase
    .from(JAM_TABLES.messages)
    .insert({ room_code: code, sender_id: userId, sender_name: handle, body })
    .select()
    .single();
  return { message: (data as JamMessage | null) ?? null, error: error as QueryError | null };
}

export async function transferHostRpc(supabase: JamClient, code: string): Promise<boolean> {
  const { data } = await supabase.rpc(JAM_RPCS.transferHost, { p_room_code: code });
  return Boolean(data);
}

/** Count-only usage recording, fire-and-forget (legacy record* RPCs). */
export function recordJamUse(supabase: JamClient, rpc: string, params?: Record<string, unknown>): void {
  void supabase.rpc(rpc, params).then(
    () => {},
    () => {},
  );
}

// --- YouTube search / paste-link metadata ---------------------------

export async function searchYouTube(
  supabase: JamClient,
  query: string,
  signal: AbortSignal,
): Promise<{ results: JamSearchResult[]; error: string | null; status: number }> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const response = await fetch(`${JAM.searchEndpoint}?q=${encodeURIComponent(query)}`, {
    headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
    signal,
  });
  const data = (await response.json().catch(() => null)) as {
    results?: JamSearchResult[];
    error?: string;
  } | null;
  if (!response.ok)
    return {
      results: [],
      error: data?.error ?? "Search failed. Paste a link in the same bar instead.",
      status: response.status,
    };
  return { results: data?.results ?? [], error: null, status: response.status };
}

export async function enrichPastedTrack(track: JamTrack): Promise<JamTrack> {
  try {
    const response = await fetch(`${JAM_EXTERNAL.youtubeOembed}${encodeURIComponent(track.url)}`, {
      signal: AbortSignal.timeout(JAM.oembedTimeoutMs),
    });
    if (response.ok) {
      const meta = (await response.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return {
        ...track,
        title: meta.title ?? null,
        subtitle: meta.author_name ?? "YouTube",
        thumbnail: meta.thumbnail_url ?? null,
      };
    }
  } catch {
    // Fallback title/thumbnail still render.
  }
  return track;
}

// --- Synced lyrics (LRCLIB: no key, CORS-open) ----------------------

export interface LyricLine {
  time: number;
  text: string;
}

export interface LyricsResult {
  status: "synced" | "plain" | "instrumental" | "not-found";
  lines: LyricLine[];
  plain: string[];
  artist: string;
  track: string;
}

const LYRICS_NOISE =
  /\b(official|video|audio|lyrics?|lyrical|visualiser|visualizer|full song|music video|hd|4k|remaster(?:ed)?|explicit|clean version|m\/?v|teaser|trailer|whatsapp status|status video|slowed|reverb|sped up|nightcore|8d audio|bass boosted|karaoke|instrumental|cover|remix)\b/i;

function cleanChannel(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\s*-\s*topic$/i, "")
    .replace(/\b(vevo|official)\b/gi, "")
    .trim();
}

function cleanTrackName(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(LYRICS_NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface LyricsGuess {
  artist: string;
  track: string;
}

function lyricsGuesses(room: JamRoom): LyricsGuess[] {
  const rawTitle = String(room.track_title ?? "").trim();
  const channel = cleanChannel(room.track_subtitle);
  const guesses: LyricsGuess[] = [];
  const add = (artist: string, track: string) => {
    const cleanArtist = LYRICS_NOISE.test(artist) ? "" : cleanChannel(artist);
    const cleanTrack = cleanTrackName(track);
    if (!cleanTrack) return;
    if (guesses.some((g) => g.artist === cleanArtist && g.track === cleanTrack)) return;
    guesses.push({ artist: cleanArtist, track: cleanTrack });
  };
  const dashParts = rawTitle.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    add(dashParts[0], dashParts.slice(1).join(" - "));
    add(dashParts[dashParts.length - 1], dashParts.slice(0, -1).join(" - "));
  }
  const pipeParts = rawTitle.split("|");
  if (pipeParts.length >= 2) add(channel, pipeParts[0]);
  add(channel, rawTitle);
  add("", rawTitle);
  return guesses;
}

function textScore(want: string, got: string): number {
  const norm = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const a = new Set(norm(want).split(" ").filter(Boolean));
  const b = new Set(norm(got).split(" ").filter(Boolean));
  if (!a.size || !b.size) return 0;
  const hit = [...a].filter((token) => b.has(token)).length;
  return hit / Math.max(a.size, b.size);
}

interface LrclibItem {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

function parseSyncedLyrics(text: string | null | undefined): LyricLine[] {
  const lines: LyricLine[] = [];
  let offset = 0;
  for (const raw of String(text ?? "").split("\n")) {
    const offsetMatch = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (offsetMatch) {
      offset = Number(offsetMatch[1]) / 1000;
      continue;
    }
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const lyric = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const stamp of stamps)
      lines.push({ time: Number(stamp[1]) * 60 + Number(stamp[2]) + offset, text: lyric });
  }
  return lines.sort((a, b) => a.time - b.time);
}

function parsePlainLyrics(text: string | null | undefined): string[] {
  return String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function findLyrics(
  room: JamRoom,
  durationSeconds: number,
  signal: AbortSignal,
): Promise<LyricsResult> {
  const guesses = lyricsGuesses(room);
  const duration = Math.round(durationSeconds || room.track_duration_seconds || 0) || null;
  let best: { item: LrclibItem; score: number } | null = null;
  const consider = (item: LrclibItem) => {
    // Never show another song's lyrics: demand a real title match.
    const scored = guesses.map((guess) => {
      const titleScore = Math.max(
        textScore(guess.track, item.trackName ?? ""),
        textScore(cleanTrackName(room.track_title), item.trackName ?? ""),
      );
      const artistScore = guess.artist ? textScore(guess.artist, item.artistName ?? "") : 0.5;
      let score = titleScore * 2 + artistScore;
      if (duration && item.duration) {
        const diff = Math.abs(duration - Number(item.duration));
        if (diff <= 3) score += 0.5;
        else if (diff > 15) score -= 1;
      }
      return { titleScore, score };
    });
    const top = scored.sort((a, b) => b.score - a.score)[0];
    if (!top || top.titleScore < 0.5) return;
    if (!best || top.score > best.score) best = { item, score: top.score };
  };
  const tryJson = async (url: string): Promise<unknown> => {
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  };
  const searches: string[] = [];
  for (const guess of guesses.slice(0, 3)) {
    const params = new URLSearchParams({ track_name: guess.track });
    if (guess.artist) params.set("artist_name", guess.artist);
    searches.push(`${JAM.lyrics.searchApiUrl}?${params}`);
  }
  for (const url of searches) {
    const items = await tryJson(url);
    if (Array.isArray(items))
      items.forEach((item) => {
        consider(item as LrclibItem);
      });
    if (best) break;
  }
  if (!best) {
    for (const guess of guesses.filter((g) => g.artist).slice(0, 3)) {
      const params = new URLSearchParams({
        artist_name: guess.artist,
        track_name: guess.track,
      });
      if (duration) params.set("duration", String(duration));
      const item = await tryJson(`${JAM.lyrics.getApiUrl}?${params}`);
      if (item && typeof item === "object") consider(item as LrclibItem);
      if (best) break;
    }
  }
  if (!best) return { status: "not-found", lines: [], plain: [], artist: "", track: "" };
  const item = (best as { item: LrclibItem }).item;
  const base = { artist: item.artistName ?? "", track: item.trackName ?? "" };
  if (item.instrumental) return { status: "instrumental", lines: [], plain: [], ...base };
  const lines = parseSyncedLyrics(item.syncedLyrics);
  if (lines.length) return { status: "synced", lines, plain: [], ...base };
  const plain = parsePlainLyrics(item.plainLyrics);
  if (plain.length) return { status: "plain", lines: [], plain, ...base };
  return { status: "not-found", lines: [], plain: [], ...base };
}

// --- Saved playlists (this device only) -----------------------------
// No playlist backend: a saved playlist is a named list of tracks in
// localStorage, loaded back into the room queue through the normal
// add-to-queue path (duplicates still skipped there).
export const JAM_PLAYLISTS_STORAGE_KEY = "dayboard-jam-playlists-v1";

export interface SavedPlaylist {
  id: string;
  name: string;
  tracks: JamTrack[];
  savedAt: string;
}

function isJamTrack(value: unknown): value is JamTrack {
  if (!value || typeof value !== "object") return false;
  const track = value as JamTrack;
  return (
    typeof track.provider === "string" &&
    typeof track.videoId === "string" &&
    track.videoId.length > 0 &&
    typeof track.url === "string" &&
    track.url.length > 0
  );
}

export function parseSavedPlaylists(raw: string | null | undefined): SavedPlaylist[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const playlist = entry as SavedPlaylist;
      if (typeof playlist.id !== "string" || typeof playlist.name !== "string" || !playlist.name.trim()) {
        return [];
      }
      const tracks = Array.isArray(playlist.tracks) ? playlist.tracks.filter(isJamTrack) : [];
      if (!tracks.length) return [];
      return [
        {
          id: playlist.id,
          name: playlist.name.trim().slice(0, 80),
          tracks: tracks.map((track) => ({
            provider: track.provider,
            videoId: track.videoId,
            url: track.url,
            title: typeof track.title === "string" ? track.title : null,
            subtitle: typeof track.subtitle === "string" ? track.subtitle : null,
            thumbnail: typeof track.thumbnail === "string" ? track.thumbnail : null,
            durationSeconds: typeof track.durationSeconds === "number" ? track.durationSeconds : null,
          })),
          savedAt: typeof playlist.savedAt === "string" ? playlist.savedAt : "",
        },
      ];
    });
  } catch {
    return [];
  }
}

export function loadSavedPlaylists(): SavedPlaylist[] {
  try {
    return parseSavedPlaylists(localStorage.getItem(JAM_PLAYLISTS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function saveSavedPlaylists(playlists: readonly SavedPlaylist[]): void {
  try {
    localStorage.setItem(JAM_PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists));
  } catch {
    // Device-local playlists are best-effort.
  }
}

/** Snapshot queue + history tracks into a playlist, deduped by track. */
export function playlistFromTracks(
  name: string,
  tracks: readonly JamTrack[],
  now: Date,
): SavedPlaylist | null {
  const seen = new Set<string>();
  const unique = tracks.filter((track) => {
    const key = trackKeyOf(track);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!name.trim() || !unique.length) return null;
  return {
    id: `${now.getTime().toString(36)}-${unique.length}`,
    name: name.trim().slice(0, 80),
    tracks: unique,
    savedAt: now.toISOString(),
  };
}

// --- Emoji reactions (through the existing room chat) ---------------
// A reaction is a chat message containing exactly one reaction
// emoji, so it syncs to everyone with no new table; counts are
// derived from the messages already on screen.
export const JAM_REACTIONS = ["❤️", "🔥", "👏", "😂", "🎉"] as const;
export type JamReaction = (typeof JAM_REACTIONS)[number];

/** Quick reactions plus any single emoji from the full picker. */
export function isReactionMessage(body: string): boolean {
  const text = body.trim();
  if ((JAM_REACTIONS as readonly string[]).includes(text)) return true;
  // One grapheme that is an emoji (picker sends exactly one).
  return /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*$/u.test(text);
}

export function reactionCounts(
  messages: readonly Pick<JamMessage, "body">[],
): { emoji: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const message of messages) {
    const body = message.body.trim();
    if (isReactionMessage(body)) counts.set(body, (counts.get(body) ?? 0) + 1);
  }
  const quick = JAM_REACTIONS.filter((emoji) => counts.has(emoji));
  const extra = [...counts.keys()].filter((emoji) => !(JAM_REACTIONS as readonly string[]).includes(emoji));
  return [...quick, ...extra].map((emoji) => ({ emoji, count: counts.get(emoji) ?? 0 }));
}
