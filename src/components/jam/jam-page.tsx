"use client";

// Jam page (legacy listen.html + scripts/listen.js): private
// 6-digit code rooms only — no public rooms, no recent rooms.
// Create/join by code (QR + invite link), synced YouTube playback
// over Supabase realtime with automatic sync (no Sync button),
// queue with ETA/voting/Play-next/drag, recently played, room
// chat, synced lyrics, sleep timer, Surround in the lobby.
// Status reads Playing/Paused only. Mobile is one column.
import {
  ChevronDown,
  ChevronUp,
  Copy,
  GripVertical,
  MoonStar,
  Pause,
  Play,
  QrCode as QrIcon,
  RotateCcw,
  Send,
  Shuffle,
  SkipForward,
  Trash2,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QrCode } from "@/components/jam/qr-code";

// Emoji Mart picker: chunk loads only when "More" is pressed.
const JamEmojiPicker = dynamic(() => import("@/components/jam/emoji-picker").then((m) => m.JamEmojiPicker), {
  ssr: false,
});
// Ambient visual shell loads with the room, not the Jam first paint.
const JamAmbientVisual = dynamic(
  () => import("@/components/jam/ambient-visual").then((m) => m.JamAmbientVisual),
  { ssr: false },
);
// Join-code boxes + QR scanner load after first paint; placeholders
// keep the same layout so nothing shifts.
const CodeInput = dynamic(() => import("@/components/ui/code-input").then((m) => m.CodeInput), {
  ssr: false,
  loading: () => (
    <div aria-hidden className="flex min-w-0 flex-1 items-center gap-1.5">
      {[0, 1, 2, 3, 4, 5].map((slot) => (
        <span
          key={slot}
          className="grid h-12 min-w-0 flex-1 place-items-center rounded-[var(--radius-inner)] border border-border bg-cobalt-inner shadow-depth-inner"
        />
      ))}
    </div>
  ),
});
const QrScannerButton = dynamic(() => import("@/components/ui/qr-scanner").then((m) => m.QrScannerButton), {
  ssr: false,
  loading: () => (
    <Button type="button" variant="secondary" disabled>
      Scan room QR
    </Button>
  ),
});

import { Surround } from "@/components/jam/surround";
import { ReportButton } from "@/components/lost/content-report";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SimpleScroll } from "@/components/ui/simple-scroll";
import { Slider } from "@/components/ui/slider";
import { SortableList } from "@/components/ui/sortable-list";
import { WidgetBoundary } from "@/components/ui/widget-boundary";
import { ROUTES } from "@/lib/config/routes";
import { formatEnInTime } from "@/lib/data/date-format";
import {
  claimQueueItem,
  clearQueueRows,
  clearSkipVotes,
  createRoomRpc,
  deleteMemberRow,
  deleteQueueItem,
  deleteRoom,
  enrichPastedTrack,
  expectedPosition,
  fetchHistory,
  fetchIdentityHandle,
  fetchJamFlags,
  fetchMembers,
  fetchMessages,
  fetchMyRoom,
  fetchQueue,
  fetchQueueVotes,
  fetchRoomByCode,
  fetchRoomRow,
  fetchSkipVotes,
  findLyrics,
  fmtTime,
  fmtTotal,
  heartbeatMember,
  insertQueueItem,
  isReactionMessage,
  JAM,
  JAM_COPY,
  JAM_FLAGS_ON,
  JAM_REACTIONS,
  JAM_RPCS,
  JAM_STORAGE_KEYS,
  JAM_TABLES,
  type JamClient,
  type JamFlags,
  type JamHistoryItem,
  type JamMember,
  type JamMessage,
  type JamQueueItem,
  type JamQueueVote,
  type JamRoom,
  type JamSearchResult,
  type JamSkipVote,
  type JamTrack,
  type LyricsResult,
  loadSavedPlaylists,
  nextQueueItem,
  parseYouTubeLink,
  playlistFromTracks,
  presentMembers,
  queueEtas,
  type RoomPatch,
  reactionCounts,
  recordJamUse,
  type SavedPlaylist,
  safeLabel,
  saveSavedPlaylists,
  searchYouTube,
  sendChatMessage,
  setQueuePlayNextRpc,
  setQueueSortOrders,
  toggleQueueVoteRow,
  toggleSkipVoteRow,
  touchRoomActivity,
  trackKeyOf,
  trackSubtitle,
  trackThumb,
  trackTitle,
  transferHostRpc,
  updateRoomPatch,
  updateRoomState,
  withTimeout,
} from "@/lib/data/jam";
import { plainError } from "@/lib/data/plain-error";
import { JAM_PLAYER_SLOTS, jamPlayerApiRef, useJamPlayerStore } from "@/lib/store/jam-player";
import { cn } from "@/lib/utils";

type Phase = "loading" | "auth-retry" | "lobby" | "room";

function TrackMeta({
  title,
  subtitle,
  thumb,
  extra,
}: {
  title: string;
  subtitle: string;
  thumb: string;
  extra?: string;
}) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      {thumb ? (
        // biome-ignore lint/performance/noImgElement: YouTube thumbnail URLs are not covered by next/image remote patterns
        <img src={thumb} alt="" loading="lazy" className="h-11 w-16 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="h-11 w-16 shrink-0 rounded-lg bg-cobalt-inner-hover" aria-hidden />
      )}
      <span className="min-w-0">
        <strong className="block truncate text-sm">{title}</strong>
        <small className="block truncate text-[length:var(--type-small)] font-medium text-cobalt-muted">
          {subtitle}
          {extra ?? ""}
        </small>
      </span>
    </span>
  );
}

export function JamPage() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [supabase, setSupabase] = useState<JamClient | null>(null);
  const [userId, setUserId] = useState("");
  const [handle, setHandle] = useState("Listener");
  const [flags, setFlags] = useState<JamFlags>(JAM_FLAGS_ON);

  const [myRoom, setMyRoom] = useState<JamRoom | null>(null);
  const [myRoomMembers, setMyRoomMembers] = useState(0);
  const [lobbyStatus, setLobbyStatus] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [createOpen, setCreateOpen] = useState(true);

  const [room, setRoom] = useState<JamRoom | null>(null);
  const [queue, setQueue] = useState<JamQueueItem[]>([]);
  const [queueVotes, setQueueVotes] = useState<JamQueueVote[]>([]);
  const [messages, setMessages] = useState<JamMessage[]>([]);
  const [historyItems, setHistoryItems] = useState<JamHistoryItem[]>([]);
  const [skipVotes, setSkipVotes] = useState<JamSkipVote[]>([]);
  const [members, setMembers] = useState<JamMember[]>([]);
  const [status, setStatus] = useState("");
  const [chatStatus, setChatStatus] = useState("");
  const [playlists, setPlaylists] = useState<SavedPlaylist[]>([]);
  const [playlistName, setPlaylistName] = useState("");
  const [playlistStatus, setPlaylistStatus] = useState("");
  const [loadingPlaylist, setLoadingPlaylist] = useState<string | null>(null);

  useEffect(() => {
    setPlaylists(loadSavedPlaylists());
  }, []);
  const [chatText, setChatText] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  const [qrOpen, setQrOpen] = useState(false);
  const [confirm, setConfirm] = useState<"end" | "end-mine" | "clear" | null>(null);
  const [clockTick, setClockTick] = useState(0);
  const [, setLocalTick] = useState(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<JamSearchResult[]>([]);
  const [searchStatus, setSearchStatus] = useState<string>(JAM_COPY.searchNote);

  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [lyrics, setLyrics] = useState<(LyricsResult & { key: string }) | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [requeueFeedback, setRequeueFeedback] = useState<Record<string, string>>({});
  const [seekDraft, setSeekDraft] = useState<number | null>(null);

  const playerApiRef = jamPlayerApiRef;
  const roomRef = useRef<JamRoom | null>(null);
  roomRef.current = room;
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const membersRef = useRef(members);
  membersRef.current = members;
  const skipVotesRef = useRef(skipVotes);
  skipVotesRef.current = skipVotes;
  const flagsRef = useRef(flags);
  flagsRef.current = flags;
  const supabaseRef = useRef<JamClient | null>(null);
  supabaseRef.current = supabase;
  const userRef = useRef({ id: userId, handle });
  userRef.current = { id: userId, handle };
  const enterSeqRef = useRef(0);
  const channelRef = useRef<ReturnType<JamClient["channel"]> | null>(null);
  const subscribedRef = useRef(false);
  const leavingRef = useRef(false);
  const autoSyncRef = useRef({ at: 0, busy: false });
  const searchRef = useRef({
    seq: 0,
    abort: null as AbortController | null,
    timer: 0,
    lastKey: "",
    inFlightKey: "",
  });
  const sleepRef = useRef({ busy: false, handledKey: "" });
  const voteSkipBusyRef = useRef(false);
  const lyricsCacheRef = useRef(new Map<string, LyricsResult>());
  const lyricsRecordedRef = useRef(new Set<string>());
  const chatListRef = useRef<HTMLUListElement | null>(null);
  const lyricsBodyRef = useRef<HTMLDivElement | null>(null);

  const isHost = Boolean(room && room.host_id === userId);
  const present = useMemo(() => {
    const people = presentMembers(members);
    if (room && !people.some((m) => m.user_id === userId))
      people.unshift({
        room_code: room.code,
        user_id: userId,
        display_name: handle,
        is_host: isHost,
        joined_at: "",
        last_seen_at: new Date().toISOString(),
      });
    return people;
  }, [members, room, userId, handle, isHost]);
  const needed = Math.max(1, Math.floor(present.length / 2) + 1);
  const nextItem = useMemo(() => nextQueueItem(queue, queueVotes, flags), [queue, queueVotes, flags]);
  const knownDuration = playerApiRef.current?.duration() || room?.track_duration_seconds || 0;
  // clockTick re-runs ETA math as the room position advances.
  const etas = useMemo(
    () => queueEtas(room, queue, nextItem, knownDuration + clockTick * 0),
    [room, queue, nextItem, knownDuration, clockTick],
  );

  const savedRoomCode = useCallback((): string | null => {
    try {
      return sessionStorage.getItem(JAM_STORAGE_KEYS.room);
    } catch {
      return null;
    }
  }, []);
  const saveRoomCode = useCallback((code: string) => {
    try {
      sessionStorage.setItem(JAM_STORAGE_KEYS.room, code);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const clearSavedRoomCode = useCallback(() => {
    try {
      sessionStorage.removeItem(JAM_STORAGE_KEYS.room);
      sessionStorage.removeItem(JAM_STORAGE_KEYS.roomState);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const saveRoomSnapshot = useCallback((snapshotRoom: JamRoom | null) => {
    if (!snapshotRoom?.code) return;
    try {
      const snapshot: Record<string, unknown> = {};
      for (const field of [
        "code",
        "host_id",
        "provider",
        "video_id",
        "track_url",
        "track_title",
        "track_subtitle",
        "track_thumbnail",
        "track_duration_seconds",
        "is_playing",
        "position_seconds",
        "state_updated_at",
        "expires_at",
      ] as const)
        snapshot[field] = snapshotRoom[field] ?? null;
      sessionStorage.setItem(
        JAM_STORAGE_KEYS.roomState,
        JSON.stringify({ code: snapshotRoom.code, savedAt: Date.now(), room: snapshot }),
      );
    } catch {
      /* storage unavailable */
    }
  }, []);

  const applyRoom = useCallback(
    (next: JamRoom | null) => {
      roomRef.current = next;
      setRoom(next);
      if (next) saveRoomSnapshot(next);
    },
    [saveRoomSnapshot],
  );

  const refreshFlags = useCallback(async () => {
    const client = supabaseRef.current;
    if (!client) return;
    const next = await fetchJamFlags(client);
    if (next) setFlags(next);
  }, []);

  const refreshMyRoom = useCallback(async () => {
    const client = supabaseRef.current;
    if (!client || !userRef.current.id) return null;
    const result = await fetchMyRoom(client, userRef.current.id);
    if (!result) return null; // transient: keep last known
    setMyRoom(result.room);
    setMyRoomMembers(result.members);
    return result.room;
  }, []);

  // --- Room data refreshers (keep previous data on error) ----------
  const refreshQueue = useCallback(async () => {
    const client = supabaseRef.current;
    const code = roomRef.current?.code;
    if (!client || !code) return;
    const data = await fetchQueue(client, code);
    if (data && roomRef.current?.code === code) setQueue(data);
  }, []);
  const refreshQueueVotes = useCallback(async () => {
    const client = supabaseRef.current;
    const code = roomRef.current?.code;
    if (!client || !code) return;
    const data = await fetchQueueVotes(client, code);
    if (data && roomRef.current?.code === code) setQueueVotes(data);
  }, []);
  const refreshHistory = useCallback(async () => {
    const client = supabaseRef.current;
    const code = roomRef.current?.code;
    if (!client || !code) return;
    const data = await fetchHistory(client, code);
    if (data && roomRef.current?.code === code) setHistoryItems(data);
  }, []);
  const refreshMessages = useCallback(async () => {
    const client = supabaseRef.current;
    const code = roomRef.current?.code;
    if (!client || !code) return;
    const data = await fetchMessages(client, code);
    if (data && roomRef.current?.code === code) setMessages(data);
  }, []);
  const refreshSkipVotes = useCallback(async () => {
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    const data = await fetchSkipVotes(client, current.code, current.track_url);
    if (data && roomRef.current?.code === current.code) setSkipVotes(data);
  }, []);
  const refreshMembers = useCallback(async () => {
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    const data = await fetchMembers(client, current.code);
    if (!data || roomRef.current?.code !== current.code) return;
    setMembers(data);
    // Host gone long enough: longest-present member claims the room.
    const host = data.find((m) => m.user_id === current.host_id);
    const hostGone = !host || Date.now() - new Date(host.last_seen_at).getTime() > JAM.hostTransferStaleMs;
    if (current.host_id !== userRef.current.id && hostGone) {
      const transferred = await transferHostRpc(client, current.code);
      if (transferred) setStatus("Host left — you are the host now.");
    }
  }, []);

  const heartbeat = useCallback(async () => {
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    await heartbeatMember(client, current, userRef.current.id, userRef.current.handle);
  }, []);

  const touchActivity = useCallback(async () => {
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    const data = await touchRoomActivity(client, current.code);
    if (data && roomRef.current?.code === current.code) applyRoom(data);
  }, [applyRoom]);

  // --- Enter / leave -------------------------------------------------
  const enterRoom = useCallback(
    (data: JamRoom) => {
      enterSeqRef.current++;
      setQueue([]);
      setQueueVotes([]);
      setMessages([]);
      setHistoryItems([]);
      setSkipVotes([]);
      setMembers([]);
      setSearchResults([]);
      setSearchQuery("");
      setSearchStatus(JAM_COPY.searchNote);
      setStatus("");
      setChatStatus("");
      setLyrics(null);
      setLyricsOpen(false);
      leavingRef.current = false;
      applyRoom(data);
      setPhase("room");
      saveRoomCode(data.code);
      try {
        history.replaceState(null, "", `${ROUTES.listen}?room=${data.code}`);
      } catch {
        /* URL update only */
      }
      void refreshFlags();
      // Membership row first: queue/chat/history/votes are
      // member-only server-side.
      void heartbeat().then(() =>
        Promise.allSettled([
          refreshQueue(),
          refreshQueueVotes(),
          refreshMessages(),
          refreshHistory(),
          refreshSkipVotes(),
          refreshMembers(),
        ]),
      );
    },
    [
      applyRoom,
      heartbeat,
      refreshFlags,
      refreshHistory,
      refreshMembers,
      refreshMessages,
      refreshQueue,
      refreshQueueVotes,
      refreshSkipVotes,
      saveRoomCode,
    ],
  );

  const leave = useCallback(
    async (message?: string) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      const leavingCode = roomRef.current?.code ?? null;
      clearSavedRoomCode();
      useJamPlayerStore.getState().clear();
      applyRoom(null);
      setQueue([]);
      setQueueVotes([]);
      setMessages([]);
      setHistoryItems([]);
      setSkipVotes([]);
      setMembers([]);
      setSearchResults([]);
      setQrOpen(false);
      setConfirm(null);
      setLobbyStatus(message ?? "");
      setPhase("lobby");
      try {
        history.replaceState(null, "", ROUTES.listen);
      } catch {
        /* URL cleanup only */
      }
      const client = supabaseRef.current;
      try {
        if (client && leavingCode && !message) await deleteMemberRow(client, leavingCode, userRef.current.id);
        await refreshMyRoom();
      } finally {
        leavingRef.current = false;
      }
    },
    [applyRoom, clearSavedRoomCode, refreshMyRoom],
  );
  const leaveRef = useRef(leave);
  leaveRef.current = leave;

  const joinRoom = useCallback(
    async (rawCode: string) => {
      const client = supabaseRef.current;
      if (!client) return;
      const code = String(rawCode ?? "")
        .replace(/\D/g, "")
        .slice(0, JAM.codeLength);
      if (roomRef.current?.code === code) return;
      if (code.length !== JAM.codeLength) {
        setLobbyStatus("Enter the 6 digit room code.");
        setJoinCode(code);
        return;
      }
      const seq = ++enterSeqRef.current;
      setJoining(true);
      try {
        const { room: found, error } = await fetchRoomByCode(client, code);
        if (seq !== enterSeqRef.current || roomRef.current) return;
        if (error || !found) {
          if (savedRoomCode() === code) clearSavedRoomCode();
          if (new URLSearchParams(location.search).get("room") === code) {
            try {
              history.replaceState(null, "", ROUTES.listen);
            } catch {
              /* URL cleanup only */
            }
          }
          setJoinCode(code);
          setLobbyStatus(
            error?.message === "timeout"
              ? "Joining timed out. Check your connection and try again."
              : error
                ? plainError(error, "Could not join right now. Try again.")
                : "That room code was not found, or the room has ended.",
          );
          return;
        }
        enterRoom(found);
      } finally {
        setJoining(false);
      }
    },
    [clearSavedRoomCode, enterRoom, savedRoomCode],
  );

  const createRoom = useCallback(async () => {
    const client = supabaseRef.current;
    if (!client || roomRef.current) return;
    if (myRoom) {
      enterRoom(myRoom);
      return;
    }
    const seq = ++enterSeqRef.current;
    setCreating(true);
    try {
      // The insert can land long before the RPC response arrives, so
      // race the RPC against polling for the created room.
      const rpc = createRoomRpc(client, userRef.current.handle);
      const deadline = Date.now() + JAM.createTimeoutMs;
      let rpcResult: Awaited<typeof rpc> | null = null;
      void rpc.then((result) => {
        rpcResult = result;
      });
      while (!roomRef.current && seq === enterSeqRef.current) {
        const winner = await Promise.race([
          rpc.then((result) => ({ result })),
          new Promise<{ poll: true }>((resolve) =>
            setTimeout(() => resolve({ poll: true }), JAM.createPollMs),
          ),
        ]);
        if ("result" in winner) {
          rpcResult = winner.result;
          break;
        }
        if (Date.now() >= deadline) break;
        await Promise.race([
          refreshMyRoom(),
          new Promise((resolve) => setTimeout(resolve, JAM.createPollMs)),
        ]);
        const found = await fetchMyRoom(client, userRef.current.id);
        if (found?.room && seq === enterSeqRef.current && !roomRef.current) {
          enterRoom(found.room);
          return;
        }
        if (rpcResult) break;
      }
      if (roomRef.current || seq !== enterSeqRef.current) return;
      const { data, error } = rpcResult ?? (await rpc);
      if (data && !error) {
        setMyRoom(data);
        enterRoom(data);
        return;
      }
      setLobbyStatus("Checking whether your room was created…");
      const found = await fetchMyRoom(client, userRef.current.id);
      if (roomRef.current || seq !== enterSeqRef.current) return;
      if (found?.room) {
        enterRoom(found.room);
        return;
      }
      setLobbyStatus(
        error?.message === "timeout"
          ? "Creating timed out. Check your connection and try again."
          : plainError(error, "Could not create a room. Try again."),
      );
    } catch (error) {
      if (!roomRef.current && seq === enterSeqRef.current)
        setLobbyStatus(plainError(error, "Could not create a room. Try again."));
    } finally {
      setCreating(false);
    }
  }, [enterRoom, myRoom, refreshMyRoom]);

  // --- Auth (session-first, legacy retry rules) ----------------------
  const init = useCallback(async () => {
    setPhase("loading");
    let client: JamClient;
    try {
      const { jamClient } = await import("@/lib/data/jam");
      client = await jamClient();
    } catch {
      setPhase("auth-retry");
      return;
    }
    supabaseRef.current = client;
    setSupabase(client);
    const authCall = <T,>(fn: () => Promise<T>) =>
      Promise.race([
        Promise.resolve()
          .then(fn)
          .catch((error: Error) => ({ data: null, error }) as T),
        new Promise<T>((resolve) =>
          setTimeout(() => resolve({ data: null, error: new Error("timeout") } as T), JAM.joinTimeoutMs),
        ),
      ]);
    let user: { id: string } | null = null;
    let definitiveSignedOut = false;
    for (let attempt = 0; attempt < JAM.authRetryAttempts && !user; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, JAM.authRetryMs));
      const sessionResult = await authCall(() => client.auth.getSession());
      user = sessionResult?.data?.session?.user ?? null;
      if (user) break;
      if (!sessionResult?.error) {
        definitiveSignedOut = true;
        break;
      }
      const refreshed = await authCall(() => client.auth.refreshSession());
      user = refreshed?.data?.session?.user ?? null;
      const refreshError = refreshed?.error?.message ?? "";
      if (!user && /invalid|refresh token|not found/i.test(refreshError)) {
        definitiveSignedOut = true;
        break;
      }
    }
    if (!user) {
      if (definitiveSignedOut) {
        const signInUrl = new URL(ROUTES.signin, location.href);
        signInUrl.searchParams.set("return", `${location.pathname}${location.search}`);
        location.replace(signInUrl.href);
        return;
      }
      setPhase("auth-retry");
      return;
    }
    userRef.current = { id: user.id, handle: userRef.current.handle };
    setUserId(user.id);
    const identity = await fetchIdentityHandle(client, user.id);
    userRef.current = { id: user.id, handle: identity };
    setHandle(identity);
    const [mine, nextFlags] = await Promise.all([fetchMyRoom(client, user.id), fetchJamFlags(client)]);
    if (mine) {
      setMyRoom(mine.room);
      setMyRoomMembers(mine.members);
    }
    if (nextFlags) setFlags(nextFlags);
    setPhase("lobby");
    // Auto-rejoin only on first load (URL code or this tab's saved
    // room); lobby re-renders never retry it.
    const codeParam = new URLSearchParams(location.search).get("room") || savedRoomCode();
    if (codeParam) void joinRoom(codeParam);
  }, [joinRoom, savedRoomCode]);

  useEffect(() => {
    void init();
  }, [init]);

  // Lobby poll: a room created on another device appears here.
  useEffect(() => {
    if (phase !== "lobby") return;
    const timer = window.setInterval(() => {
      if (document.hidden || creating || joining) return;
      void refreshMyRoom();
      void refreshFlags();
    }, JAM.lobbyRefreshMs);
    const onFocus = () => {
      void refreshMyRoom();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [phase, creating, joining, refreshMyRoom, refreshFlags]);

  // --- Realtime (legacy channel + postgres_changes) ------------------
  const roomCode = room?.code ?? null;
  useEffect(() => {
    const client = supabaseRef.current;
    if (!client || !roomCode) return;
    const seq = ++enterSeqRef.current;
    let pollTimer: number | null = null;
    const stopPolling = () => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      pollTimer = null;
    };
    const startPolling = () => {
      if (pollTimer !== null) return;
      const poll = () => {
        if (roomRef.current?.code !== roomCode) return;
        void resyncRoomRef.current();
        void refreshQueue();
        void refreshQueueVotes();
        void refreshMessages();
        void refreshHistory();
        void refreshSkipVotes();
        void refreshMembers();
      };
      poll();
      pollTimer = window.setInterval(poll, JAM.lobbyRefreshMs);
    };
    const channel = client.channel(`listening-${roomCode}-${seq}`, {
      config: { presence: { key: userRef.current.id } },
    });
    channel
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: JAM_TABLES.rooms, filter: `code=eq.${roomCode}` },
        (payload: { eventType: string; new: Record<string, unknown> }) => {
          if (payload.eventType === "DELETE") {
            void leaveRef.current("The host ended the room.");
            return;
          }
          if (roomRef.current?.code === roomCode) applyRoom(payload.new as unknown as JamRoom);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: JAM_TABLES.queue, filter: `room_code=eq.${roomCode}` },
        () => void refreshQueue(),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: JAM_TABLES.messages, filter: `room_code=eq.${roomCode}` },
        (payload: { new: Record<string, unknown> }) => {
          const incoming = payload.new as unknown as JamMessage;
          setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: JAM_TABLES.history, filter: `room_code=eq.${roomCode}` },
        () => void refreshHistory(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: JAM_TABLES.skipVotes, filter: `room_code=eq.${roomCode}` },
        () => void refreshSkipVotes(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: JAM_TABLES.queueVotes, filter: `room_code=eq.${roomCode}` },
        () => void refreshQueueVotes(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: JAM_TABLES.members, filter: `room_code=eq.${roomCode}` },
        () => void refreshMembers(),
      )
      .on("presence", { event: "sync" }, () => void refreshMembers())
      .subscribe((subscribeStatus: string) => {
        if (subscribeStatus === "SUBSCRIBED") {
          stopPolling();
          subscribedRef.current = true;
          channelRef.current = channel;
          void channel.track({
            name: userRef.current.handle,
            host: roomRef.current?.host_id === userRef.current.id,
          });
        } else if (
          subscribeStatus === "CHANNEL_ERROR" ||
          subscribeStatus === "TIMED_OUT" ||
          subscribeStatus === "CLOSED"
        ) {
          // Realtime error fallback: poll everything the channel
          // would have pushed until it (re)subscribes, so a dropped
          // socket never freezes the room.
          subscribedRef.current = false;
          startPolling();
        }
      });
    channelRef.current = channel;
    return () => {
      subscribedRef.current = false;
      channelRef.current = null;
      stopPolling();
      void withTimeout(client.removeChannel(channel));
    };
  }, [
    roomCode,
    applyRoom,
    refreshHistory,
    refreshMembers,
    refreshMessages,
    refreshQueue,
    refreshQueueVotes,
    refreshSkipVotes,
  ]);

  // Presence retrack on host transfer: payload must follow host_id.
  const hostId = room?.host_id ?? null;
  useEffect(() => {
    if (!subscribedRef.current || !channelRef.current || !userRef.current.id) return;
    void channelRef.current.track({
      name: userRef.current.handle,
      host: hostId === userRef.current.id,
    });
  }, [hostId]);

  // Member heartbeat (even when hidden: host may be in another tab).
  useEffect(() => {
    if (!roomCode) return;
    const timer = window.setInterval(() => {
      void heartbeat();
      void refreshMembers();
    }, JAM.memberHeartbeatMs);
    const onPageHide = () => {
      const current = roomRef.current;
      if (current) {
        saveRoomCode(current.code);
        saveRoomSnapshot(current);
      }
    };
    const onVisible = () => {
      if (document.hidden) return;
      void heartbeat();
      void refreshMembers();
      if (roomRef.current?.track_url) void resyncRoomRef.current();
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [roomCode, heartbeat, refreshMembers, saveRoomCode, saveRoomSnapshot]);

  // --- Playback writes ------------------------------------------------
  const setState = useCallback(
    async (patch: RoomPatch): Promise<boolean> => {
      const client = supabaseRef.current;
      const current = roomRef.current;
      if (!client || !current) return false;
      const { room: data, error } = await updateRoomState(client, current.code, patch);
      if (roomRef.current?.code !== current.code) return false;
      if (error || !data) {
        setStatus("Could not update the room. Try again.");
        return false;
      }
      applyRoom(data);
      // Restart/new track at 0 seeks+plays now, not after cooldown.
      playerApiRef.current?.syncPlayer(patch.position_seconds === 0);
      return true;
    },
    [applyRoom],
  );

  const clearVotes = useCallback(async () => {
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    setSkipVotes([]);
    await clearSkipVotes(client, current.code);
  }, []);

  const playTrack = useCallback(
    async (track: JamTrack) => {
      await clearVotes();
      const ok = await setState({
        provider: track.provider,
        video_id: track.videoId,
        track_url: track.url,
        track_title: track.title,
        track_subtitle: track.subtitle,
        track_thumbnail: track.thumbnail,
        track_duration_seconds: track.durationSeconds,
        is_playing: true,
        position_seconds: 0,
      });
      if (ok) setStatus("Playing for everyone.");
      return ok;
    },
    [clearVotes, setState],
  );

  const playNext = useCallback(async () => {
    const client = supabaseRef.current;
    const item = nextQueueItem(queueRef.current, queueVotes, flagsRef.current);
    if (!client || !item) {
      setStatus("Queue is empty.");
      return;
    }
    const { claimed, error } = await claimQueueItem(client, item.id);
    if (error) {
      setStatus("Could not skip. Try again.");
      return;
    }
    if (!claimed) {
      void refreshQueue();
      return;
    }
    await playTrack({
      provider: item.provider,
      videoId: item.video_id,
      url: item.track_url,
      title: item.track_title,
      subtitle: item.track_subtitle,
      thumbnail: item.track_thumbnail,
      durationSeconds: item.duration_seconds,
    });
    void refreshQueue();
  }, [playTrack, queueVotes, refreshQueue]);
  const playNextRef = useRef(playNext);
  playNextRef.current = playNext;

  // Auto-sync: re-fetch the room row, force the local player to it.
  // Never writes room state. Silent — no button, no status spam.
  const resyncRoom = useCallback(async () => {
    const current = roomRef.current;
    const client = supabaseRef.current;
    if (!current?.track_url || !client || autoSyncRef.current.busy) return;
    autoSyncRef.current.busy = true;
    try {
      const data = await fetchRoomRow(client, current.code);
      if (data && roomRef.current?.code === current.code) applyRoom(data);
      playerApiRef.current?.syncPlayer(true);
    } finally {
      autoSyncRef.current.busy = false;
    }
  }, [applyRoom]);
  const resyncRoomRef = useRef(resyncRoom);
  resyncRoomRef.current = resyncRoom;

  const maybeAutoSync = useCallback(() => {
    const current = roomRef.current;
    if (!current?.track_url) return;
    const local = playerApiRef.current?.localPlayback();
    const duration = playerApiRef.current?.duration() || current.track_duration_seconds || 0;
    const target = duration
      ? Math.min(expectedPosition(current), Math.max(0, duration - 1))
      : expectedPosition(current);
    const drift = Math.abs((playerApiRef.current?.currentTime() ?? target) - target);
    const neededSync = !local?.matchesRoom || drift > JAM.driftThresholdSeconds;
    if (!neededSync || autoSyncRef.current.busy) return;
    if (Date.now() - autoSyncRef.current.at < JAM.driftCheckMs) return;
    autoSyncRef.current.at = Date.now();
    void resyncRoom();
  }, [resyncRoom]);

  // Sleep timer: shared countdown; only the setter's device pauses.
  const sleepEndsAt = room?.sleep_timer_ends_at ? new Date(room.sleep_timer_ends_at).getTime() : 0;
  const writeSleepTimer = useCallback(
    async (minutes: number | null): Promise<boolean> => {
      const client = supabaseRef.current;
      const current = roomRef.current;
      if (!client || !current) return false;
      const patch: RoomPatch = minutes
        ? {
            sleep_timer_ends_at: new Date(Date.now() + minutes * 60 * 1000).toISOString(),
            sleep_timer_set_by: userRef.current.id,
            sleep_timer_set_by_name: userRef.current.handle,
            sleep_timer_minutes: minutes,
          }
        : {
            sleep_timer_ends_at: null,
            sleep_timer_set_by: null,
            sleep_timer_set_by_name: null,
            sleep_timer_minutes: null,
          };
      const { room: data, error } = await updateRoomPatch(client, current.code, patch);
      if (roomRef.current?.code !== current.code) return false;
      if (error || !data) {
        setStatus("Could not set the sleep timer. Try again.");
        return false;
      }
      applyRoom(data);
      return true;
    },
    [applyRoom],
  );

  const maybeFireSleepTimer = useCallback(async () => {
    const current = roomRef.current;
    if (!current?.sleep_timer_ends_at || !flagsRef.current.sleepTimer) return;
    if (sleepRef.current.busy || current.sleep_timer_set_by !== userRef.current.id) return;
    const left = new Date(current.sleep_timer_ends_at).getTime() - Date.now();
    if (left > 0) return;
    const key = `${current.code}|${current.sleep_timer_ends_at}`;
    if (sleepRef.current.handledKey === key) return;
    sleepRef.current.handledKey = key;
    sleepRef.current.busy = true;
    try {
      if (-left > JAM.sleepGraceMs) {
        if (await writeSleepTimer(null))
          setStatus("That sleep timer ended while you were away, so music kept playing.");
        return;
      }
      const ok = await setState({
        is_playing: false,
        position_seconds: expectedPosition(current),
        sleep_timer_ends_at: null,
        sleep_timer_set_by: null,
        sleep_timer_set_by_name: null,
        sleep_timer_minutes: null,
      });
      if (ok) setStatus("Sleep timer ended. Music paused for everyone.");
    } finally {
      sleepRef.current.busy = false;
    }
  }, [setState, writeSleepTimer]);

  // Clock: position/seek/sleep countdown + auto-sync check.
  useEffect(() => {
    if (!roomCode) return;
    const timer = window.setInterval(() => {
      setClockTick((t) => t + 1);
      maybeAutoSync();
      void maybeFireSleepTimer();
    }, JAM.clockMs);
    return () => window.clearInterval(timer);
  }, [roomCode, maybeAutoSync, maybeFireSleepTimer]);

  // Vote-skip threshold reached.
  useEffect(() => {
    if (!room?.track_url || voteSkipBusyRef.current) return;
    if (skipVotes.length >= needed && present.length > 1) {
      voteSkipBusyRef.current = true;
      const votedTrack = room.track_url;
      void (async () => {
        try {
          await clearVotes();
          if (roomRef.current?.track_url !== votedTrack) return;
          if (queueRef.current.length) await playNextRef.current();
          else await setState({ is_playing: false, position_seconds: 0 });
          setStatus("Skipped by vote.");
        } finally {
          voteSkipBusyRef.current = false;
        }
      })();
    }
  }, [room, skipVotes, needed, present.length, clearVotes, setState]);

  const togglePlay = useCallback(async () => {
    const current = roomRef.current;
    if (!current?.track_url) return;
    const local = playerApiRef.current?.localPlayback();
    if (local && !local.matchesRoom) {
      // Only this device is out of step (autoplay blocked): fix it
      // synchronously inside the tap, never pause the room.
      playerApiRef.current?.syncPlayer(true);
      setLocalTick((t) => t + 1);
      await resyncRoom();
      setLocalTick((t) => t + 1);
      return;
    }
    const localTime = playerApiRef.current?.currentTime();
    await setState({
      is_playing: !current.is_playing,
      position_seconds: localTime && localTime > 0 ? localTime : expectedPosition(current),
    });
    setLocalTick((t) => t + 1);
  }, [resyncRoom, setState]);

  const onPlayerEnded = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    const endedKey = `${current.code}|${current.video_id}|${current.state_updated_at}`;
    void (async () => {
      if (queueRef.current.length) await playNextRef.current();
      else if (
        roomRef.current &&
        `${roomRef.current.code}|${roomRef.current.video_id}|${roomRef.current.state_updated_at}` === endedKey
      )
        await setState({ is_playing: false, position_seconds: 0 });
    })();
  }, [setState]);

  // Publish to the persistent shell player (never unmounts on
  // route change; handy bar republishes its own handlers off-page).
  useEffect(() => {
    if (room) useJamPlayerStore.getState().publishRoom(room);
  }, [room]);
  useEffect(() => {
    useJamPlayerStore.getState().publishHandlers({
      onIntent: (isPlaying, positionSeconds) =>
        void setState({ is_playing: isPlaying, position_seconds: positionSeconds }),
      onEnded: onPlayerEnded,
      onError: () => setStatus("This video cannot play here (restricted or removed). Skip to the next song."),
      onLocalState: () => setLocalTick((t) => t + 1),
      onTick: () => {
        maybeAutoSync();
        setLocalTick((t) => t + 1);
      },
    });
  }, [setState, onPlayerEnded, maybeAutoSync]);

  // --- Search / add ---------------------------------------------------
  const runSearch = useCallback(
    async (rawQuery: string) => {
      const client = supabaseRef.current;
      if (!client) return;
      const query = rawQuery.trim().slice(0, JAM.searchMaxLength);
      if (query.length < JAM.searchMinLength) return;
      const key = query.toLowerCase();
      const search = searchRef.current;
      if (key === search.inFlightKey) return;
      if (key === search.lastKey && searchResults.length) return;
      const parsedLink = parseYouTubeLink(query);
      if (parsedLink) {
        const enriched = await enrichPastedTrack(parsedLink);
        setSearchResults([
          {
            provider: "youtube",
            id: enriched.videoId ?? query,
            title: enriched.title ?? "YouTube video",
            subtitle: enriched.subtitle ?? "YouTube",
            url: enriched.url,
            thumbnail: enriched.thumbnail,
            durationSeconds: enriched.durationSeconds,
          },
        ]);
        search.lastKey = key;
        setSearchStatus("Link ready — play or queue it.");
        return;
      }
      const seq = ++search.seq;
      search.abort?.abort();
      const controller = new AbortController();
      search.abort = controller;
      const timer = window.setTimeout(() => controller.abort(), JAM.searchClientTimeoutMs);
      search.inFlightKey = key;
      setSearchStatus("Searching…");
      try {
        const { results, error } = await searchYouTube(client, query, controller.signal);
        if (seq !== search.seq) return;
        if (error) {
          setSearchResults([]);
          setSearchStatus(error);
          return;
        }
        setSearchResults(results);
        search.lastKey = key;
        setSearchStatus(results.length ? JAM_COPY.searchNote : "No songs found. Try another search.");
      } catch {
        if (seq !== search.seq) return;
        search.lastKey = "";
        setSearchResults([]);
        setSearchStatus("Search failed. Check your connection, or paste a link in the same bar.");
      } finally {
        window.clearTimeout(timer);
        if (search.inFlightKey === key) search.inFlightKey = "";
      }
    },
    [searchResults.length],
  );

  const onSearchInput = (value: string) => {
    setSearchQuery(value);
    const search = searchRef.current;
    window.clearTimeout(search.timer);
    const query = value.trim();
    search.seq++;
    search.abort?.abort();
    search.inFlightKey = "";
    if (query.length < JAM.searchMinLength) {
      setSearchResults([]);
      search.lastKey = "";
      setSearchStatus(JAM_COPY.searchNote);
      return;
    }
    setSearchStatus("Searching…");
    search.timer = window.setTimeout(() => void runSearch(query), JAM.searchDebounceMs);
  };

  const addParsedTrack = useCallback(
    async (
      track: JamTrack,
      action: "play" | "queue",
      options: { allowCurrent?: boolean } = {},
    ): Promise<boolean> => {
      const client = supabaseRef.current;
      const current = roomRef.current;
      if (!client || !current) return false;
      const key = trackKeyOf(track);
      if (
        action === "queue" &&
        ((!options.allowCurrent && trackKeyOf(current) === key) ||
          queueRef.current.some((q) => trackKeyOf(q) === key))
      ) {
        setStatus("Already in the queue — duplicates are skipped.");
        return false;
      }
      if (action === "play") return playTrack(track);
      const error = await insertQueueItem(
        client,
        current,
        userRef.current.id,
        userRef.current.handle,
        track,
        (queueRef.current.at(-1)?.sort_order ?? Date.now()) + JAM.queueSortStep,
      );
      if (!error) void touchActivity();
      setStatus(
        error
          ? error.code === "23505"
            ? "Already in the queue."
            : "Could not add to the queue."
          : "Added to the queue.",
      );
      if (!error) void refreshQueue();
      return !error;
    },
    [playTrack, refreshQueue, touchActivity],
  );

  // --- Queue actions ----------------------------------------------------
  const shuffleQueue = async () => {
    if (queue.length < 2 || !supabase) return;
    const shuffled = [...queue].sort(() => Math.random() - 0.5);
    const base = Date.now();
    const ok = await setQueueSortOrders(
      supabase,
      shuffled.map((item, i) => ({ id: item.id, sortOrder: base + i * JAM.queueSortStep })),
    );
    setStatus(ok ? "Queue shuffled." : "Could not shuffle.");
    void refreshQueue();
  };

  const moveQueued = async (item: JamQueueItem, dir: -1 | 1) => {
    const index = queue.findIndex((q) => q.id === item.id);
    const other = queue[index + dir];
    if (index < 0 || !other || !supabase) return;
    const a = item.sort_order ?? index * JAM.queueSortStep;
    const b = other.sort_order ?? (index + dir) * JAM.queueSortStep;
    const ok = await setQueueSortOrders(supabase, [
      { id: item.id, sortOrder: a === b ? b + dir : b },
      { id: other.id, sortOrder: a },
    ]);
    if (!ok) setStatus("Could not reorder the queue.");
    void refreshQueue();
  };

  // Queue drag reorder: central dnd-kit SortableList owns dragging;
  // here we only persist the new order (same sort_order contract).
  const reorderQueue = async (order: JamQueueItem[]) => {
    queueRef.current = order;
    setQueue(order);
    if (!supabase) return;
    const base = Math.min(...order.map((item, i) => item.sort_order ?? i * JAM.queueSortStep));
    const ok = await setQueueSortOrders(
      supabase,
      order.map((item, i) => ({ id: item.id, sortOrder: base + i * JAM.queueSortStep })),
    );
    if (!ok) setStatus("Could not reorder the queue.");
    void touchActivity();
    void refreshQueue();
  };

  // --- Chat -------------------------------------------------------------
  // biome-ignore lint/correctness/useExhaustiveDependencies: messages is the scroll trigger
  useEffect(() => {
    const el = chatListRef.current;
    // SimpleBar owns the scroller on desktop; native ul on mobile.
    const scroller = el?.closest<HTMLElement>(".simplebar-content-wrapper") ?? el;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }, [messages]);

  const sendChat = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = chatText.trim();
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!body || !client || !current) return;
    const { message, error } = await sendChatMessage(
      client,
      current.code,
      userRef.current.id,
      userRef.current.handle,
      body.slice(0, JAM.maxChatLength),
    );
    if (error) {
      setChatStatus("Message could not send. Try again.");
      return;
    }
    setChatStatus("");
    setChatText((prev) => (prev.trim() === body ? "" : prev));
    void touchActivity();
    if (message) setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
  };

  // Emoji reaction: one chat message with exactly the emoji, so it
  // reaches everyone through the existing chat sync.
  const sendReaction = async (emoji: string) => {
    const client = supabaseRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    const { message, error } = await sendChatMessage(
      client,
      current.code,
      userRef.current.id,
      userRef.current.handle,
      emoji,
    );
    if (error) {
      setChatStatus("Reaction could not send. Try again.");
      return;
    }
    setChatStatus("");
    void touchActivity();
    if (message) setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
  };

  // Saved playlists (this device): snapshot queue + recently played,
  // load back through the normal add-to-queue path.
  const savePlaylist = () => {
    const tracks: JamTrack[] = [
      ...queue.map((item) => ({
        provider: item.provider,
        videoId: item.video_id,
        url: item.track_url,
        title: item.track_title,
        subtitle: item.track_subtitle,
        thumbnail: item.track_thumbnail,
        durationSeconds: item.duration_seconds,
      })),
      ...historyItems.map((item) => ({
        provider: item.provider,
        videoId: item.video_id,
        url: item.track_url,
        title: item.track_title,
        subtitle: item.track_subtitle,
        thumbnail: item.track_thumbnail,
        durationSeconds: item.duration_seconds,
      })),
    ];
    const playlist = playlistFromTracks(
      playlistName || `Playlist ${playlists.length + 1}`,
      tracks,
      new Date(),
    );
    if (!playlist) {
      setPlaylistStatus("Queue or play something first, then save it as a playlist.");
      return;
    }
    const next = [playlist, ...playlists];
    setPlaylists(next);
    saveSavedPlaylists(next);
    setPlaylistName("");
    setPlaylistStatus(`Saved “${playlist.name}” on this device (${playlist.tracks.length} tracks).`);
  };

  const loadPlaylist = async (playlist: SavedPlaylist) => {
    setLoadingPlaylist(playlist.id);
    let added = 0;
    for (const track of playlist.tracks) {
      // Sequential on purpose: each add refreshes the queue order.
      if (await addParsedTrack(track, "queue", { allowCurrent: true })) added++;
    }
    setLoadingPlaylist(null);
    setPlaylistStatus(
      added
        ? `Queued ${added} of ${playlist.tracks.length} tracks from “${playlist.name}”.`
        : `Nothing new to queue from “${playlist.name}” — those tracks are already here.`,
    );
  };

  const deletePlaylist = (id: string) => {
    const next = playlists.filter((playlist) => playlist.id !== id);
    setPlaylists(next);
    saveSavedPlaylists(next);
    setPlaylistStatus("Playlist deleted from this device.");
  };

  // --- Lyrics -------------------------------------------------------------
  const lyricsKey = room?.track_url ? `${trackKeyOf(room)}|${trackTitle(room)}|${trackSubtitle(room)}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: lyricsKey captures the track; refetching on room/lyrics identity would loop
  useEffect(() => {
    if (!lyricsOpen || !flags.lyrics || !room?.track_url || !lyricsKey) return;
    if (lyrics?.key === lyricsKey) return;
    const cached = lyricsCacheRef.current.get(lyricsKey);
    if (cached) {
      setLyrics({ ...cached, key: lyricsKey });
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), JAM.lyrics.timeoutMs);
    setLyricsLoading(true);
    void findLyrics(room, knownDuration, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        const cache = lyricsCacheRef.current;
        cache.delete(lyricsKey);
        cache.set(lyricsKey, result);
        while (cache.size > JAM.lyrics.cacheMaxEntries) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cache.delete(oldest);
        }
        setLyrics({ ...result, key: lyricsKey });
        const client = supabaseRef.current;
        if (client && roomRef.current && !lyricsRecordedRef.current.has(lyricsKey)) {
          lyricsRecordedRef.current.add(lyricsKey);
          recordJamUse(client, JAM_RPCS.recordLyricsUse, {
            p_found: result.status !== "not-found",
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLyrics({ status: "not-found", lines: [], plain: [], artist: "", track: "", key: lyricsKey });
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (!controller.signal.aborted) setLyricsLoading(false);
      });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [lyricsOpen, flags.lyrics, lyricsKey]);

  const activeLyricIndex = useMemo(() => {
    if (lyrics?.status !== "synced" || !room) return -1;
    const position = expectedPosition(room) + clockTick * 0;
    let index = -1;
    lyrics.lines.forEach((line, i) => {
      if (line.time <= position) index = i;
    });
    return index;
  }, [lyrics, room, clockTick]);

  useEffect(() => {
    const body = lyricsBodyRef.current;
    if (!body || activeLyricIndex < 0) return;
    const line = body.querySelector<HTMLElement>(`[data-lyric-line="${activeLyricIndex}"]`);
    if (line) body.scrollTop = line.offsetTop - body.clientHeight / 2 + line.clientHeight / 2;
  }, [activeLyricIndex]);

  // --- Derived playback labels -------------------------------------------
  const local = room?.track_url
    ? (playerApiRef.current?.localPlayback() ?? { playing: room.is_playing, matchesRoom: true })
    : { playing: Boolean(room?.is_playing), matchesRoom: true };
  const playbackStatus = !room
    ? ""
    : !local.matchesRoom
      ? local.playing
        ? JAM_COPY.localPlayingLabel
        : JAM_COPY.localPausedLabel
      : room.is_playing
        ? JAM_COPY.playingLabel
        : JAM_COPY.pausedLabel;
  const position = room ? expectedPosition(room) : 0;
  const sleepLeft = sleepEndsAt ? sleepEndsAt - Date.now() : 0;
  const sleepCountdown = !sleepEndsAt
    ? ""
    : sleepLeft > 0
      ? `${fmtTime(sleepLeft / 1000)} left · set by ${safeLabel(room?.sleep_timer_set_by_name)}`
      : room?.sleep_timer_set_by === userId
        ? ""
        : `Sleep timer ended · ${safeLabel(room?.sleep_timer_set_by_name)} is not here, so music keeps playing`;
  const inviteUrl = room
    ? `${typeof window !== "undefined" ? window.location.origin : ""}${ROUTES.listen}?room=${room.code}`
    : "";
  const queueKnownSeconds = queue.reduce((sum, q) => sum + (q.duration_seconds || 0), 0);
  const queueUnknown = queue.some((q) => !q.duration_seconds);

  // --- Render -------------------------------------------------------------
  if (phase === "loading") {
    return (
      <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell" aria-busy="true">
        <header>
          <p className="flex items-center gap-2 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
            <span className="size-2 rounded-full bg-cobalt-badge" aria-hidden />
            {JAM_COPY.kicker}
          </p>
          <h1 className="mt-2 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
            {JAM_COPY.title}
          </h1>
          <p className="mt-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
            {JAM_COPY.intro}
          </p>
        </header>
        <Card className="glass">
          <CardContent className="">
            <p className="font-semibold text-cobalt-muted" role="status">
              Checking your session…
            </p>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (phase === "auth-retry") {
    return (
      <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
        <header>
          <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
            {JAM_COPY.kicker}
          </p>
          <h1 className="mt-2 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
            {JAM_COPY.title}
          </h1>
        </header>
        <Card className="glass">
          <CardContent className="flex flex-col gap-3">
            <h2 className="text-lg font-extrabold">Checking your session…</h2>
            <p className="font-medium text-cobalt-muted">
              Your session could not be verified just now. You have not been signed out.
            </p>
            <Button className="w-full compact:w-auto" onClick={() => void init()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      </section>
    );
  }

  const expiryText = (row: JamRoom) => {
    const mins = Math.max(0, Math.round((new Date(row.expires_at).getTime() - Date.now()) / 60000));
    const at = formatEnInTime(new Date(row.expires_at));
    return `Auto-closes in ${mins} min (${at}) if inactive`;
  };

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <p className="flex items-center gap-2 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
          <span className="size-2 rounded-full bg-cobalt-badge" aria-hidden />
          {JAM_COPY.kicker}
        </p>
        <h1 className="mt-2 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          {JAM_COPY.title}
        </h1>
        <p className="mt-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">{JAM_COPY.intro}</p>
      </header>

      {phase === "lobby" && (
        <>
          <div className="grid grid-cols-1 gap-4 min701:grid-cols-2">
            {myRoom ? (
              <Card className="glass">
                <CardContent className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-sm font-extrabold">Your active room</h2>
                    <span className="text-base font-extrabold tracking-[length:var(--tracking-wide)] text-cobalt-cta tabular-nums">
                      {myRoom.code}
                    </span>
                  </div>
                  <p className="font-medium text-cobalt-muted">
                    {myRoom.track_url
                      ? `${trackTitle(myRoom)} · ${trackSubtitle(myRoom)} · ${myRoom.is_playing ? JAM_COPY.playingLabel : JAM_COPY.pausedLabel}`
                      : "No song yet"}
                  </p>
                  <p className="text-sm font-medium text-cobalt-muted">
                    {myRoomMembers} in room · {expiryText(myRoom)}
                  </p>
                  <p className="text-sm font-medium text-cobalt-muted">
                    You can create a new room after this one ends or expires.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button className="flex-1" onClick={() => enterRoom(myRoom)}>
                      Enter room
                    </Button>
                    <Button variant="secondary" className="flex-1" onClick={() => setConfirm("end-mine")}>
                      End room
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card className="glass">
                <CardContent className="flex flex-col gap-3 p-4">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 text-left"
                    aria-expanded={createOpen}
                    onClick={() => setCreateOpen((v) => !v)}
                  >
                    <span className="text-sm font-extrabold">Create a room</span>
                    <ChevronDown
                      className={cn(
                        "size-5 shrink-0 text-cobalt-muted transition-transform",
                        createOpen && "rotate-180",
                      )}
                      aria-hidden
                    />
                  </button>
                  {createOpen && (
                    <>
                      <p className="font-medium text-cobalt-muted">
                        You become the host. Everyone in the room can add, drag to reorder, vote for queued
                        songs, remove, play, pause, seek and skip. A random 6 digit room code is generated for
                        you to share. Rooms auto-close after 60 minutes of inactivity.
                      </p>
                      <Button className="w-full" disabled={creating} onClick={() => void createRoom()}>
                        {creating ? "Creating…" : "Create room"}
                      </Button>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            <Card className="glass">
              <CardContent className="flex flex-col gap-3 p-4">
                <h2 className="text-sm font-extrabold">Join a room</h2>
                <p className="font-medium text-cobalt-muted">Enter the 6 digit code your friend shared.</p>
                <form
                  className="flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void joinRoom(joinCode);
                  }}
                >
                  <CodeInput
                    value={joinCode}
                    onChange={setJoinCode}
                    length={JAM.codeLength}
                    disabled={joining}
                    ariaLabel="Room code, 6 digits"
                    onComplete={(code) => void joinRoom(code)}
                  />
                  <Button
                    type="submit"
                    className="shrink-0"
                    disabled={joining || joinCode.length !== JAM.codeLength}
                  >
                    {joining ? "Joining…" : "Join"}
                  </Button>
                </form>
                {flags.qr ? (
                  <QrScannerButton
                    codeLength={JAM.codeLength}
                    disabled={joining}
                    onCode={(code) => {
                      setJoinCode(code);
                      void joinRoom(code);
                    }}
                  />
                ) : null}
              </CardContent>
            </Card>
          </div>

          {flags.multiSpeaker && supabase && <Surround supabase={supabase} />}
          {lobbyStatus && (
            <p className="font-semibold text-cobalt-muted" role="status">
              {lobbyStatus}
            </p>
          )}
        </>
      )}

      {phase === "room" && room && (
        <Card className="glass">
          <CardContent className="flex flex-col gap-5">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
                    Room code
                  </p>
                  <div className="text-base font-extrabold tracking-[length:var(--tracking-wide)] text-cobalt-cta tabular-nums">
                    {room.code}
                  </div>
                  <p className="mt-1 text-sm font-medium text-cobalt-muted">
                    Host: {safeLabel(room.host_name)}
                    {isHost ? " (you)" : ""} · Share the code or this page link. Auto-closes after 60 minutes
                    of inactivity.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void (async () => {
                        try {
                          await navigator.clipboard.writeText(inviteUrl);
                          setCopied(true);
                          window.clearTimeout(copiedTimer.current);
                          copiedTimer.current = window.setTimeout(
                            () => setCopied(false),
                            JAM.copiedFeedbackMs,
                          );
                        } catch {
                          setStatus(`Copy the room code instead: ${room.code}`);
                        }
                      })();
                    }}
                  >
                    <Copy aria-hidden />
                    {copied ? "Copied" : "Copy invite link"}
                  </Button>
                  {flags.qr && (
                    <Button variant="secondary" aria-expanded={qrOpen} onClick={() => setQrOpen(true)}>
                      <QrIcon aria-hidden />
                      {JAM_COPY.qrLabel}
                    </Button>
                  )}
                  <Button variant="secondary" onClick={() => void leave()}>
                    Leave
                  </Button>
                  {isHost && (
                    <Button variant="danger" onClick={() => setConfirm("end")}>
                      End room
                    </Button>
                  )}
                </div>
              </div>
              <fieldset className="flex flex-wrap gap-2" aria-label="People in the room">
                {present.map((member) => (
                  <Badge key={member.user_id} variant="secondary">
                    {safeLabel(member.display_name)}
                    {member.user_id === room.host_id ? " · host" : ""}
                  </Badge>
                ))}
              </fieldset>
            </div>

            {room.track_url && room.video_id ? (
              <>
                <TrackMeta title={trackTitle(room)} subtitle={trackSubtitle(room)} thumb={trackThumb(room)} />
                {/* Persistent shell player positions itself over this slot. */}
                <div
                  id={JAM_PLAYER_SLOTS.page}
                  className="aspect-video w-full overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner"
                />
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    <Button data-jam-toggle className="min-w-28 flex-1" onClick={() => void togglePlay()}>
                      {local.playing ? <Pause aria-hidden /> : <Play aria-hidden />}
                      {local.playing ? "Pause" : "Play"}
                    </Button>
                    <Button
                      data-jam-next
                      variant="secondary"
                      className="flex-1"
                      disabled={!queue.length}
                      onClick={() => void playNext()}
                    >
                      <SkipForward aria-hidden />
                      Next
                    </Button>
                    {flags.replay && (
                      <Button
                        variant="secondary"
                        className="flex-1"
                        onClick={() => {
                          void (async () => {
                            await clearVotes();
                            const ok = await setState({ is_playing: true, position_seconds: 0 });
                            if (ok && supabase)
                              recordJamUse(supabase, JAM_RPCS.recordReplay, {
                                p_room_code: room.code,
                              });
                            setStatus(
                              ok
                                ? "Playing again from the start for everyone."
                                : "Could not restart the song. Try again.",
                            );
                          })();
                        }}
                      >
                        <RotateCcw aria-hidden />
                        {JAM_COPY.replayLabel}
                      </Button>
                    )}
                    <Button
                      data-jam-vote-skip
                      variant="secondary"
                      className="flex-1"
                      aria-pressed={skipVotes.some((v) => v.user_id === userId)}
                      onClick={() => {
                        void (async () => {
                          if (!supabase) return;
                          const mine = skipVotes.some((v) => v.user_id === userId);
                          const error = await toggleSkipVoteRow(supabase, room, userId, mine);
                          if (error && error.code !== "23505") {
                            setStatus("Vote could not be counted.");
                            return;
                          }
                          void touchActivity();
                          await refreshSkipVotes();
                        })();
                      }}
                    >
                      Vote skip {skipVotes.length}/{needed}
                    </Button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold tabular-nums">{fmtTime(position)}</span>
                    <Slider
                      min={0}
                      max={100}
                      value={[
                        seekDraft ?? (knownDuration ? Math.min(100, (position / knownDuration) * 100) : 0),
                      ]}
                      aria-label="Seek"
                      className="min-w-0 flex-1"
                      onValueChange={([value]) => setSeekDraft(value)}
                      onPointerUp={() => {
                        if (seekDraft !== null && knownDuration)
                          void setState({ position_seconds: (seekDraft / 100) * knownDuration });
                        setSeekDraft(null);
                      }}
                      onKeyUp={() => {
                        if (seekDraft !== null && knownDuration)
                          void setState({ position_seconds: (seekDraft / 100) * knownDuration });
                        setSeekDraft(null);
                      }}
                      onPointerCancel={() => setSeekDraft(null)}
                      onBlur={() => setSeekDraft(null)}
                    />
                    <span className="text-sm font-bold tabular-nums">
                      {knownDuration ? fmtTime(knownDuration) : ""}
                    </span>
                    <span className="text-sm font-extrabold" role="status">
                      {playbackStatus}
                    </span>
                  </div>
                  <WidgetBoundary>
                    <JamAmbientVisual
                      playing={Boolean(room.is_playing)}
                      progress={knownDuration ? Math.min(1, position / knownDuration) : 0}
                    />
                  </WidgetBoundary>
                  {knownDuration ? (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="compact"
                        aria-label="Back 15 seconds"
                        onClick={() => void setState({ position_seconds: Math.max(0, position - 15) })}
                      >
                        −15s
                      </Button>
                      <button
                        type="button"
                        aria-label={`Tap to seek, currently ${fmtTime(position)} of ${fmtTime(knownDuration)}`}
                        className="relative h-11 min-w-0 flex-1 overflow-hidden rounded-full border border-border bg-cobalt-inner shadow-depth-inner"
                        onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
                          void setState({ position_seconds: fraction * knownDuration });
                        }}
                      >
                        <span
                          aria-hidden
                          className="absolute inset-y-0 left-0 bg-cobalt-cta/25"
                          style={{
                            width: `${Math.min(100, (position / knownDuration) * 100)}%`,
                          }}
                        />
                        {Array.from(
                          { length: Math.max(0, Math.floor(knownDuration / 60)) },
                          (_, minute) => minute + 1,
                        ).map((minute) => (
                          <span
                            key={minute}
                            aria-hidden
                            className="absolute inset-y-2 w-px bg-cobalt-muted/50"
                            style={{ left: `${(minute * 60 * 100) / knownDuration}%` }}
                          />
                        ))}
                        <span className="relative text-xs font-extrabold text-cobalt-muted">
                          Tap anywhere to jump there · lines are minutes
                        </span>
                      </button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="compact"
                        aria-label="Forward 15 seconds"
                        onClick={() =>
                          void setState({
                            position_seconds: Math.min(knownDuration, position + 15),
                          })
                        }
                      >
                        +15s
                      </Button>
                    </div>
                  ) : null}
                  {flags.sleepTimer && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-extrabold">
                        <MoonStar className="size-4 text-cobalt-cta" aria-hidden />
                        {JAM_COPY.sleepLabel}
                      </span>
                      {JAM.sleepOptionsMinutes.map((minutes) => (
                        <Button
                          key={minutes}
                          variant={
                            sleepEndsAt > Date.now() && room.sleep_timer_minutes === minutes
                              ? "primary"
                              : "secondary"
                          }
                          size="compact"
                          aria-pressed={sleepEndsAt > Date.now() && room.sleep_timer_minutes === minutes}
                          onClick={() => {
                            void (async () => {
                              if (sleepRef.current.busy) return;
                              sleepRef.current.busy = true;
                              try {
                                if (!(await writeSleepTimer(minutes))) return;
                                if (supabase)
                                  recordJamUse(supabase, JAM_RPCS.recordSleepTimer, {
                                    p_room_code: room.code,
                                    p_minutes: minutes,
                                  });
                                setStatus(
                                  `Sleep timer set for ${minutes} minutes. Music pauses for everyone when it ends, as long as you stay in the room.`,
                                );
                              } finally {
                                sleepRef.current.busy = false;
                              }
                            })();
                          }}
                        >
                          {minutes}m
                        </Button>
                      ))}
                      <Button
                        variant={!sleepEndsAt ? "primary" : "secondary"}
                        size="compact"
                        aria-pressed={!sleepEndsAt}
                        onClick={() => {
                          void (async () => {
                            if (await writeSleepTimer(null)) setStatus("Sleep timer cancelled.");
                          })();
                        }}
                      >
                        {sleepEndsAt ? "Cancel" : "Off"}
                      </Button>
                      {sleepCountdown && (
                        <span className="text-sm font-medium text-cobalt-muted">{sleepCountdown}</span>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="grid aspect-video w-full place-items-center rounded-[var(--radius)] border border-border bg-cobalt-inner px-6 text-center shadow-depth-inner">
                <p className="font-semibold text-cobalt-muted">{JAM_COPY.emptyText}</p>
              </div>
            )}

            {status && (
              <p className="font-semibold text-cobalt-muted" role="status">
                {status}
              </p>
            )}

            {flags.lyrics && room.track_url && (
              <section aria-label={JAM_COPY.lyrics.title} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-base font-extrabold tracking-tight">{JAM_COPY.lyrics.title}</h3>
                  <Button
                    variant="secondary"
                    size="compact"
                    aria-expanded={lyricsOpen}
                    onClick={() => setLyricsOpen((v) => !v)}
                  >
                    {lyricsOpen ? JAM_COPY.lyrics.hideLabel : JAM_COPY.lyrics.showLabel}
                  </Button>
                </div>
                {lyricsOpen && (
                  <div
                    ref={lyricsBodyRef}
                    className="relative max-h-72 overflow-y-auto rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
                  >
                    {lyricsLoading && lyrics?.key !== lyricsKey ? (
                      <p className="font-medium text-cobalt-muted">{JAM_COPY.lyrics.loading}</p>
                    ) : !lyrics || lyrics.key !== lyricsKey ? (
                      <p className="font-medium text-cobalt-muted">{JAM_COPY.lyrics.loading}</p>
                    ) : lyrics.status === "instrumental" ? (
                      <p className="font-medium text-cobalt-muted">{JAM_COPY.lyrics.instrumental}</p>
                    ) : lyrics.status === "not-found" ? (
                      <p className="font-medium text-cobalt-muted">{JAM_COPY.lyrics.notFound}</p>
                    ) : lyrics.status === "plain" ? (
                      <>
                        <p className="mb-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                          {JAM_COPY.lyrics.plain}
                        </p>
                        {(() => {
                          const seen = new Map<string, number>();
                          return lyrics.plain.map((line) => {
                            const occurrence = seen.get(line) ?? 0;
                            seen.set(line, occurrence + 1);
                            return (
                              <p key={`${line}#${occurrence}`} className="py-0.5 font-medium">
                                {line}
                              </p>
                            );
                          });
                        })()}
                        <p className="mt-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                          {JAM_COPY.lyrics.source}
                        </p>
                      </>
                    ) : (
                      <>
                        {lyrics.lines.map((line, i) => (
                          <p
                            key={`${line.time}-${line.text}`}
                            data-lyric-line={i}
                            className={cn(
                              "py-0.5 font-medium",
                              i === activeLyricIndex ? "font-extrabold text-cobalt-cta" : "text-cobalt-muted",
                            )}
                          >
                            {line.text || "♪"}
                          </p>
                        ))}
                        <p className="mt-2 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                          {JAM_COPY.lyrics.source}
                        </p>
                      </>
                    )}
                  </div>
                )}
              </section>
            )}

            <div className="flex flex-col gap-3">
              <h3 className="text-base font-extrabold tracking-tight">Play something</h3>
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  window.clearTimeout(searchRef.current.timer);
                  const query = searchQuery.trim();
                  if (query.length < JAM.searchMinLength) {
                    setSearchStatus(JAM_COPY.searchNote);
                    return;
                  }
                  searchRef.current.lastKey = "";
                  void runSearch(query);
                }}
              >
                <Input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchInput(e.target.value)}
                  autoComplete="off"
                  maxLength={JAM.searchMaxLength}
                  placeholder={JAM_COPY.searchPlaceholder}
                  aria-label="Search a song or paste a YouTube link"
                  className="min-w-0 flex-1"
                />
                <Button type="submit" className="shrink-0">
                  Search
                </Button>
              </form>
              <p className="text-sm font-medium text-cobalt-muted" role="status">
                {searchStatus}
              </p>
              {searchResults.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {searchResults.map((result) => {
                    const track: JamTrack = {
                      provider: "youtube",
                      videoId: result.id,
                      url: result.url,
                      title: result.title,
                      subtitle: result.subtitle,
                      thumbnail: result.thumbnail,
                      durationSeconds: result.durationSeconds,
                    };
                    return (
                      <li
                        key={result.id}
                        className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2 shadow-depth-inner"
                      >
                        <TrackMeta
                          title={result.title}
                          subtitle={result.subtitle}
                          thumb={result.thumbnail ?? ""}
                          extra={result.durationSeconds ? ` · ${fmtTime(result.durationSeconds)}` : ""}
                        />
                        <div className="flex shrink-0 gap-2">
                          <Button onClick={() => void addParsedTrack(track, "play")}>Play now</Button>
                          <Button variant="secondary" onClick={() => void addParsedTrack(track, "queue")}>
                            Queue
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-base font-extrabold tracking-tight">Queue</h3>
                  {queue.length > 0 && (
                    <span className="text-sm font-medium text-cobalt-muted">
                      {queue.length} item{queue.length === 1 ? "" : "s"}
                      {queueKnownSeconds ? ` · ${fmtTotal(queueKnownSeconds)}${queueUnknown ? "+" : ""}` : ""}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="compact" onClick={() => void shuffleQueue()}>
                    <Shuffle aria-hidden />
                    Shuffle
                  </Button>
                  <Button variant="secondary" size="compact" onClick={() => setConfirm("clear")}>
                    <Trash2 aria-hidden />
                    Clear
                  </Button>
                </div>
              </div>
              {queue.length > 1 && (flags.queueDrag || flags.queueVoting || flags.queuePlayNext) && (
                <p className="text-sm font-medium text-cobalt-muted">{JAM_COPY.queue.dragHint}</p>
              )}
              <SortableList
                items={queue}
                onReorder={(next) => void reorderQueue(next)}
                className="flex flex-col gap-2"
              >
                {(item, index, sortable) => {
                  const votes = queueVotes.filter((v) => v.queue_id === item.id);
                  const mine = votes.some((v) => v.user_id === userId);
                  const designated = flags.queuePlayNext && Boolean(item.play_next_at);
                  const playsNext =
                    !designated && flags.queueVoting && votes.length > 0 && nextItem?.id === item.id;
                  const extra = [
                    item.duration_seconds ? fmtTime(item.duration_seconds) : "",
                    etas[index] ?? "",
                    `added by ${safeLabel(item.added_by_name)}`,
                    playsNext ? JAM_COPY.queue.playsNextLabel : "",
                    designated
                      ? `${JAM_COPY.queue.designatedLabel}${item.play_next_by_name ? ` · set by ${safeLabel(item.play_next_by_name)}` : ""}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <li
                      ref={sortable.ref as React.Ref<HTMLLIElement>}
                      style={sortable.style}
                      className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2 shadow-depth-inner"
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="w-6 shrink-0 text-center text-sm font-extrabold tabular-nums">
                          <span className="sr-only">Queue position </span>
                          {index + 1}
                        </span>
                        {flags.queueDrag && queue.length > 1 && (
                          <button
                            type="button"
                            aria-label={JAM_COPY.queue.dragLabel}
                            className="grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-full text-cobalt-muted hover:bg-cobalt-inner-hover active:cursor-grabbing"
                            {...sortable.handleProps}
                          >
                            <GripVertical className="size-4" aria-hidden />
                          </button>
                        )}
                        <TrackMeta
                          title={trackTitle(item)}
                          subtitle={trackSubtitle(item)}
                          thumb={trackThumb(item)}
                          extra={extra ? ` · ${extra}` : ""}
                        />
                      </span>
                      <span className="flex shrink-0 flex-wrap gap-2">
                        {flags.queueVoting && (
                          <Button
                            variant={mine ? "primary" : "secondary"}
                            size="compact"
                            aria-pressed={mine}
                            onClick={() => {
                              void (async () => {
                                if (!supabase) return;
                                const error = await toggleQueueVoteRow(
                                  supabase,
                                  room.code,
                                  item.id,
                                  userId,
                                  mine,
                                );
                                if (error && error.code !== "23505") setStatus("Vote could not be counted.");
                                void touchActivity();
                                await refreshQueueVotes();
                              })();
                            }}
                          >
                            {JAM_COPY.queue.voteLabel}
                            {votes.length ? ` · ${votes.length}` : ""}
                          </Button>
                        )}
                        {flags.queuePlayNext && queue.length > 1 && (
                          <Button
                            variant={designated ? "primary" : "secondary"}
                            size="compact"
                            aria-pressed={designated}
                            disabled={designated}
                            onClick={() => {
                              void (async () => {
                                if (!supabase) return;
                                const error = await setQueuePlayNextRpc(supabase, item.id);
                                setStatus(
                                  error
                                    ? String(error.message || "").includes("turned off")
                                      ? "Play next is currently turned off."
                                      : "Could not set that song to play next."
                                    : "That song will play next, ahead of the votes.",
                                );
                                if (!error) void touchActivity();
                                void refreshQueue();
                              })();
                            }}
                          >
                            {designated ? JAM_COPY.queue.playNextActiveLabel : JAM_COPY.queue.playNextLabel}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="compact"
                          disabled={index === 0}
                          aria-label="Move up"
                          onClick={() => void moveQueued(item, -1)}
                        >
                          <ChevronUp aria-hidden />
                        </Button>
                        <Button
                          variant="secondary"
                          size="compact"
                          disabled={index === queue.length - 1}
                          aria-label="Move down"
                          onClick={() => void moveQueued(item, 1)}
                        >
                          <ChevronDown aria-hidden />
                        </Button>
                        <Button
                          variant="secondary"
                          size="compact"
                          onClick={() => {
                            void (async () => {
                              if (!supabase) return;
                              const { claimed, error } = await claimQueueItem(supabase, item.id);
                              if (error) {
                                setStatus("Could not play that item. Try again.");
                                return;
                              }
                              if (!claimed) {
                                void refreshQueue();
                                return;
                              }
                              await playTrack({
                                provider: item.provider,
                                videoId: item.video_id,
                                url: item.track_url,
                                title: item.track_title,
                                subtitle: item.track_subtitle,
                                thumbnail: item.track_thumbnail,
                                durationSeconds: item.duration_seconds,
                              });
                              void refreshQueue();
                            })();
                          }}
                        >
                          Play
                        </Button>
                        <Button
                          variant="secondary"
                          size="compact"
                          onClick={() => {
                            void (async () => {
                              if (!supabase) return;
                              const error = await deleteQueueItem(supabase, item.id);
                              setStatus(error ? "Could not remove that song." : "Removed from the queue.");
                              void refreshQueue();
                            })();
                          }}
                        >
                          Remove
                        </Button>
                      </span>
                    </li>
                  );
                }}
              </SortableList>
              {queue.length === 0 && (
                <p className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 font-medium text-cobalt-muted shadow-depth-inner">
                  Queue is empty. Anyone can add a song.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <h3 className="text-base font-extrabold tracking-tight">{JAM_COPY.queue.historyTitle}</h3>
              <ul className="flex flex-col gap-2">
                {historyItems.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2 shadow-depth-inner"
                  >
                    <TrackMeta
                      title={trackTitle(item)}
                      subtitle={trackSubtitle(item)}
                      thumb={trackThumb(item)}
                      extra={item.duration_seconds ? ` · ${fmtTime(item.duration_seconds)}` : ""}
                    />
                    {flags.queueAgain && (
                      <Button
                        variant="secondary"
                        size="compact"
                        className="shrink-0"
                        disabled={Boolean(requeueFeedback[item.id])}
                        onClick={() => {
                          void (async () => {
                            const alreadyQueued = queueRef.current.some(
                              (q) => trackKeyOf(q) === trackKeyOf(item),
                            );
                            const ok =
                              !alreadyQueued &&
                              (await addParsedTrack(
                                {
                                  provider: item.provider,
                                  videoId: item.video_id,
                                  url: item.track_url,
                                  title: item.track_title,
                                  subtitle: item.track_subtitle,
                                  thumbnail: item.track_thumbnail,
                                  durationSeconds: item.duration_seconds,
                                },
                                "queue",
                                { allowCurrent: true },
                              ));
                            if (ok && supabase)
                              recordJamUse(supabase, JAM_RPCS.recordQueueAgain, {
                                p_room_code: room.code,
                              });
                            setRequeueFeedback((prev) => ({
                              ...prev,
                              [item.id]: ok
                                ? "Queued ✓"
                                : alreadyQueued
                                  ? "Already queued"
                                  : "Could not queue",
                            }));
                            window.setTimeout(
                              () =>
                                setRequeueFeedback((prev) => {
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                }),
                              JAM.requeueFeedbackMs,
                            );
                          })();
                        }}
                      >
                        {requeueFeedback[item.id] ?? JAM_COPY.queue.againLabel}
                      </Button>
                    )}
                  </li>
                ))}
                {historyItems.length === 0 && (
                  <li className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 font-medium text-cobalt-muted shadow-depth-inner">
                    {JAM_COPY.queue.historyEmpty}
                  </li>
                )}
              </ul>
            </div>

            <section aria-label="Saved playlists" className="flex flex-col gap-3">
              <h3 className="text-base font-extrabold tracking-tight">Saved playlists</h3>
              <p className="text-sm font-medium text-cobalt-muted">
                Saved on this device only. Save the current queue and recently played, then queue them again
                in any room.
              </p>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={playlistName}
                  onChange={(event) => setPlaylistName(event.target.value)}
                  maxLength={80}
                  placeholder="Playlist name (optional)"
                  aria-label="Playlist name"
                  className="min-w-0 flex-1"
                />
                <Button type="button" className="shrink-0" onClick={savePlaylist}>
                  Save queue as playlist
                </Button>
              </div>
              {playlistStatus ? (
                <p className="text-sm font-semibold text-cobalt-muted" role="status">
                  {playlistStatus}
                </p>
              ) : null}
              {playlists.length === 0 ? (
                <p className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 font-medium text-cobalt-muted shadow-depth-inner">
                  No saved playlists on this device yet.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {playlists.map((playlist) => (
                    <li
                      key={playlist.id}
                      className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-3 py-2 shadow-depth-inner"
                    >
                      <span className="min-w-0 flex-1">
                        <strong className="block truncate text-sm">{playlist.name}</strong>
                        <small className="block text-[length:var(--type-small)] font-medium text-cobalt-muted">
                          {playlist.tracks.length} tracks
                        </small>
                      </span>
                      <span className="flex shrink-0 gap-2">
                        <Button
                          type="button"
                          size="compact"
                          disabled={loadingPlaylist !== null}
                          aria-busy={loadingPlaylist === playlist.id || undefined}
                          onClick={() => void loadPlaylist(playlist)}
                        >
                          {loadingPlaylist === playlist.id ? "Queueing…" : "Queue all"}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="compact"
                          onClick={() => deletePlaylist(playlist.id)}
                        >
                          Delete
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Room chat" className="flex flex-col gap-3">
              <h3 className="text-base font-extrabold tracking-tight">Room chat</h3>
              <SimpleScroll className="max-h-64 overflow-y-auto rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
                <ul ref={chatListRef} className="flex flex-col gap-2">
                  {messages.map((message) => (
                    <li key={message.id} className="flex min-w-0 flex-wrap items-center gap-x-2">
                      <span className="min-w-0">
                        <strong className="text-sm">{safeLabel(message.sender_name)}</strong>{" "}
                        <span
                          className={
                            isReactionMessage(message.body)
                              ? "text-xl leading-none"
                              : "font-medium break-words text-cobalt-muted"
                          }
                        >
                          {message.body}
                        </span>
                      </span>
                      {message.sender_id !== userId ? (
                        <ReportButton
                          kind="jam-message"
                          targetId={message.id}
                          targetLabel={`Jam chat message by ${safeLabel(message.sender_name)}`}
                          signedIn={Boolean(userId)}
                          className="ml-auto min-h-8 py-1 text-xs"
                        />
                      ) : null}
                    </li>
                  ))}
                  {messages.length === 0 && (
                    <li className="font-medium text-cobalt-muted">No messages yet.</li>
                  )}
                </ul>
              </SimpleScroll>
              {chatStatus && (
                <p className="text-sm font-semibold text-cobalt-muted" role="status">
                  {chatStatus}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {JAM_REACTIONS.map((emoji) => {
                  const count = reactionCounts(messages).find((entry) => entry.emoji === emoji)?.count;
                  return (
                    <Button
                      key={emoji}
                      type="button"
                      variant="secondary"
                      size="compact"
                      aria-label={`React with ${emoji}`}
                      onClick={() => void sendReaction(emoji)}
                    >
                      <span aria-hidden className="text-base leading-none">
                        {emoji}
                      </span>
                      {count ? <span className="tabular-nums">{count}</span> : null}
                    </Button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <WidgetBoundary>
                  <JamEmojiPicker onPick={(emoji) => void sendReaction(emoji)} />
                </WidgetBoundary>
                {reactionCounts(messages)
                  .filter((entry) => !(JAM_REACTIONS as readonly string[]).includes(entry.emoji))
                  .map((entry) => (
                    <Button
                      key={entry.emoji}
                      type="button"
                      variant="secondary"
                      size="compact"
                      aria-label={`React with ${entry.emoji}`}
                      onClick={() => void sendReaction(entry.emoji)}
                    >
                      <span aria-hidden className="text-base leading-none">
                        {entry.emoji}
                      </span>
                      <span className="tabular-nums">{entry.count}</span>
                    </Button>
                  ))}
              </div>
              <form className="flex gap-2" onSubmit={(event) => void sendChat(event)}>
                <Input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  maxLength={JAM.maxChatLength}
                  placeholder="Say something…"
                  aria-label="Chat message"
                  required
                  className="min-w-0 flex-1"
                />
                <Button type="submit" className="shrink-0">
                  <Send aria-hidden />
                  Send
                </Button>
              </form>
            </section>
          </CardContent>
        </Card>
      )}

      {/* QR popup: scrim blurs the background, scroll locks (Dialog). */}
      <Dialog open={qrOpen && Boolean(room)} onOpenChange={setQrOpen}>
        <DialogContent className="max-w-[var(--dimension-card-md)]">
          <DialogHeader>
            <DialogTitle>{JAM_COPY.qrHint}</DialogTitle>
            <DialogDescription>
              Room code {room?.code} · {inviteUrl}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-center">
            {room && <QrCode value={inviteUrl} label={`${JAM_COPY.qrHint}: ${room.code}`} />}
          </div>
          <DialogFooter>
            <Button variant="secondary" className="w-full" onClick={() => setQrOpen(false)}>
              {JAM_COPY.qrHideLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent className="max-w-[var(--dimension-card-lg)]">
          <DialogHeader>
            <DialogTitle>
              {confirm === "clear"
                ? "Clear the whole queue for everyone?"
                : confirm === "end-mine"
                  ? "End your room for everyone?"
                  : "End this room for everyone?"}
            </DialogTitle>
            <DialogDescription>
              {confirm === "clear"
                ? "Every queued song is removed for the whole room."
                : "The room closes for everyone in it. You can create a new one after."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" className="flex-1" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              onClick={() => {
                const action = confirm;
                setConfirm(null);
                void (async () => {
                  if (!supabase) return;
                  if (action === "clear" && room) {
                    if (!queue.length) {
                      setStatus("Queue is already empty.");
                      return;
                    }
                    const error = await clearQueueRows(supabase, room.code);
                    setStatus(error ? "Could not clear the queue." : "Queue cleared.");
                    void refreshQueue();
                  } else if (action === "end" && room) {
                    const error = await deleteRoom(supabase, room.code);
                    if (error) {
                      setStatus("Room could not be ended. Try again.");
                      return;
                    }
                    await leave("Room ended.");
                  } else if (action === "end-mine" && myRoom) {
                    const error = await deleteRoom(supabase, myRoom.code);
                    if (error) {
                      setLobbyStatus("Room could not be ended. Try again.");
                      return;
                    }
                    if (savedRoomCode() === myRoom.code) clearSavedRoomCode();
                    setMyRoom(null);
                    setMyRoomMembers(0);
                    setLobbyStatus("Room ended. You can create a new one now.");
                  }
                })();
              }}
            >
              {confirm === "clear" ? "Clear queue" : "End room"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
