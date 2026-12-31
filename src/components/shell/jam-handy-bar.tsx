"use client";

// Jam handy bar (legacy scripts/jam-mini.js): when a room is saved
// for this tab, leaving /listen keeps the listener in the room —
// playback resumes from the tab snapshot while the room row is
// re-fetched and reconciled. Desktop: vertical glass bar on the
// right, centred like the left rail. Mobile: horizontal bar above
// the dock. Only circular artwork, Play/Pause, Next, Open room and
// red Leave — no name/status/progress/time/code.
import { LogOut, Music, Pause, Play, SkipForward } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { type JamPlayerApi, YouTubePlayer } from "@/components/jam/youtube-player";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  claimQueueItem,
  clearSkipVotes,
  deleteMemberRow,
  expectedPosition,
  fetchIdentityHandle,
  fetchJamFlags,
  fetchQueue,
  fetchQueueVotes,
  fetchRoomRow,
  heartbeatMember,
  JAM,
  JAM_FLAGS_ON,
  JAM_STORAGE_KEYS,
  JAM_TABLES,
  type JamClient,
  type JamFlags,
  type JamQueueItem,
  type JamQueueVote,
  type JamRoom,
  jamClient,
  nextQueueItem,
  trackThumb,
  updateRoomState,
} from "@/lib/data/jam";
import { cn } from "@/lib/utils";

const SNAPSHOT_FIELDS = [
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
] as const;

function savedCode(): string | null {
  try {
    return sessionStorage.getItem(JAM_STORAGE_KEYS.room);
  } catch {
    return null;
  }
}
function clearSaved() {
  try {
    sessionStorage.removeItem(JAM_STORAGE_KEYS.room);
    sessionStorage.removeItem(JAM_STORAGE_KEYS.roomState);
  } catch {
    /* storage unavailable */
  }
}
function savedSnapshot(): JamRoom | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(JAM_STORAGE_KEYS.roomState) || "null") as {
      code?: string;
      savedAt?: number;
      room?: JamRoom;
    } | null;
    if (!s || s.code !== savedCode() || !s.room) return null;
    if (Date.now() - (s.savedAt ?? 0) > JAM.miniSnapshotMaxAgeMs) return null;
    if (s.room.expires_at && new Date(s.room.expires_at).getTime() < Date.now()) return null;
    return s.room;
  } catch {
    return null;
  }
}
function saveSnapshot(room: JamRoom | null) {
  if (!room?.code) return;
  try {
    const snapshot: Record<string, unknown> = {};
    for (const field of SNAPSHOT_FIELDS) snapshot[field] = room[field] ?? null;
    sessionStorage.setItem(
      JAM_STORAGE_KEYS.roomState,
      JSON.stringify({ code: room.code, savedAt: Date.now(), room: snapshot }),
    );
  } catch {
    /* storage unavailable */
  }
}

export function JamHandyBar() {
  const pathname = usePathname() ?? "/";
  const hidden = /^\/(listen|signin)\/?$/.test(pathname);
  const [room, setRoom] = useState<JamRoom | null>(null);
  const [enabled, setEnabled] = useState(true);
  // Identity as state, not just a ref: the realtime effect must
  // wait for it (snapshot room can paint before auth resolves, and
  // a channel created then would track presence as "listener" —
  // or never track at all — with nothing re-running the effect).
  const [userId, setUserId] = useState("");
  const [, setTick] = useState(0);
  const playerApiRef = useRef<JamPlayerApi | null>(null);
  const roomRef = useRef<JamRoom | null>(null);
  roomRef.current = room;
  const clientRef = useRef<JamClient | null>(null);
  const userRef = useRef({ id: "", handle: "Listener" });
  const queueRef = useRef<JamQueueItem[]>([]);
  const votesRef = useRef<JamQueueVote[]>([]);
  const flagsRef = useRef<JamFlags>(JAM_FLAGS_ON);
  const leavingRef = useRef(false);
  const channelRef = useRef<ReturnType<JamClient["channel"]> | null>(null);
  const subscribedRef = useRef(false);
  const channelSeqRef = useRef(0);

  const applyRoom = useCallback((next: JamRoom | null) => {
    roomRef.current = next;
    setRoom(next);
    if (next) saveSnapshot(next);
  }, []);

  const refreshQueue = useCallback(async () => {
    const client = clientRef.current;
    const code = roomRef.current?.code;
    if (!client || !code) return;
    const [queue, votes] = await Promise.all([fetchQueue(client, code), fetchQueueVotes(client, code)]);
    if (queue) queueRef.current = queue;
    if (votes) votesRef.current = votes;
  }, []);

  // Mount/route change: snapshot first (instant playback), verify
  // session + Admin toggle + fresh room row in parallel. pathname
  // is an intentional route-change trigger.
  // biome-ignore lint/correctness/useExhaustiveDependencies: route-change trigger
  useEffect(() => {
    if (hidden) return;
    const code = savedCode();
    if (!code) {
      applyRoom(null);
      return;
    }
    const snapshot = savedSnapshot();
    if (snapshot && roomRef.current?.code !== code) applyRoom(snapshot);
    let cancelled = false;
    void (async () => {
      const client = await jamClient().catch(() => null);
      if (!client || cancelled) return;
      clientRef.current = client;
      const [{ data: auth }, flags, fresh] = await Promise.all([
        client.auth.getUser(),
        fetchJamFlags(client),
        fetchRoomRow(client, code),
      ]);
      if (cancelled) return;
      if (flags) {
        flagsRef.current = flags;
        setEnabled(flags.miniPlayer);
        if (!flags.miniPlayer) return;
      }
      const user = auth?.user;
      if (!user || !fresh || (fresh.expires_at && new Date(fresh.expires_at).getTime() < Date.now())) {
        clearSaved();
        applyRoom(null);
        setUserId("");
        return;
      }
      userRef.current.id = user.id;
      setUserId(user.id);
      userRef.current.handle = await fetchIdentityHandle(client, user.id);
      if (cancelled) return;
      applyRoom(fresh);
      void refreshQueue();
      void heartbeatMember(client, fresh, user.id, userRef.current.handle);
    })();
    return () => {
      cancelled = true;
    };
  }, [hidden, pathname, applyRoom, refreshQueue]);

  // Right-edge clearance from the first paint of the bar (snapshot
  // included), not only once auth/realtime resolves — otherwise the
  // bar overlaps page content while identity is still loading.
  const barVisible = !hidden && enabled && room !== null;
  useEffect(() => {
    document.body.classList.toggle("jam-bar-active", barVisible);
    return () => document.body.classList.remove("jam-bar-active");
  }, [barVisible]);

  // Realtime + presence + member heartbeat while the bar is up.
  // Waits for identity (see userId above); channel topic is unique
  // per mount so a not-yet-removed previous channel can never be
  // reused after subscribe (which throws on .on()).
  const roomCode = room?.code ?? null;
  useEffect(() => {
    if (hidden || !roomCode || !enabled || !userId) return;
    let channel: ReturnType<JamClient["channel"]> | null = null;
    let cancelled = false;
    let pollTimer: number | null = null;
    const stopPolling = () => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      pollTimer = null;
    };
    // Realtime error fallback: poll room + queue until the channel
    // (re)subscribes, so a dropped socket never freezes the bar.
    const startPolling = () => {
      if (pollTimer !== null || cancelled) return;
      const poll = async () => {
        const client = clientRef.current;
        if (!client || cancelled) return;
        const fresh = await fetchRoomRow(client, roomCode).catch(() => null);
        if (cancelled) return;
        if (!fresh) {
          clearSaved();
          applyRoom(null);
          return;
        }
        applyRoom(fresh);
        void refreshQueue();
      };
      void poll();
      pollTimer = window.setInterval(() => void poll(), JAM.lobbyRefreshMs);
    };
    void (async () => {
      const client = clientRef.current ?? (await jamClient().catch(() => null));
      if (!client || cancelled) return;
      clientRef.current = client;
      const seq = ++channelSeqRef.current;
      channel = client
        .channel(`listening-mini-${roomCode}-${seq}`, {
          config: { presence: { key: userId } },
        })
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: JAM_TABLES.rooms, filter: `code=eq.${roomCode}` },
          (payload) => {
            if (payload.eventType === "DELETE") {
              clearSaved();
              applyRoom(null);
              return;
            }
            if (payload.new) applyRoom(payload.new as JamRoom);
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: JAM_TABLES.queue, filter: `room_code=eq.${roomCode}` },
          () => void refreshQueue(),
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: JAM_TABLES.queueVotes,
            filter: `room_code=eq.${roomCode}`,
          },
          () => void refreshQueue(),
        )
        .subscribe(async (status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            stopPolling();
            subscribedRef.current = true;
            channelRef.current = channel;
            await channel?.track({
              name: userRef.current.handle,
              host: roomRef.current?.host_id === userId,
            });
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            subscribedRef.current = false;
            startPolling();
          }
        });
      channelRef.current = channel;
    })();
    const heartbeat = window.setInterval(() => {
      const client = clientRef.current;
      const current = roomRef.current;
      if (client && current && userRef.current.id)
        void heartbeatMember(client, current, userRef.current.id, userRef.current.handle);
    }, JAM.memberHeartbeatMs);
    return () => {
      cancelled = true;
      subscribedRef.current = false;
      channelRef.current = null;
      stopPolling();
      window.clearInterval(heartbeat);
      const client = clientRef.current;
      if (client && channel) void client.removeChannel(channel);
    };
  }, [hidden, roomCode, enabled, userId, applyRoom, refreshQueue]);

  // Presence retrack: host transfer (or handle resolving) must
  // update this listener's presence payload, not just first track.
  const hostId = room?.host_id ?? null;
  useEffect(() => {
    if (!subscribedRef.current || !channelRef.current || !userId) return;
    void channelRef.current.track({
      name: userRef.current.handle,
      host: hostId === userId,
    });
  }, [hostId, userId]);

  const playNext = useCallback(async () => {
    const client = clientRef.current;
    const current = roomRef.current;
    if (!client || !current) return;
    await refreshQueue();
    const item = nextQueueItem(queueRef.current, votesRef.current, flagsRef.current);
    if (!item) return;
    const { claimed, error } = await claimQueueItem(client, item.id);
    if (error || !claimed) {
      void refreshQueue();
      return;
    }
    await clearSkipVotes(client, current.code);
    const { room: next } = await updateRoomState(client, current.code, {
      provider: item.provider,
      video_id: item.video_id,
      track_url: item.track_url,
      track_title: item.track_title,
      track_subtitle: item.track_subtitle,
      track_thumbnail: item.track_thumbnail,
      track_duration_seconds: item.duration_seconds,
      is_playing: true,
      position_seconds: 0,
    });
    if (next) applyRoom(next);
    void refreshQueue();
  }, [applyRoom, refreshQueue]);

  const togglePlay = useCallback(async () => {
    const client = clientRef.current;
    const current = roomRef.current;
    if (!client || !current?.track_url) return;
    const local = playerApiRef.current?.localPlayback();
    if (local && !local.matchesRoom) {
      // Only this device is out of step (autoplay blocked): fix it
      // inside the tap, never pause the room.
      playerApiRef.current?.syncPlayer(true);
      setTick((t) => t + 1);
      return;
    }
    const localTime = playerApiRef.current?.currentTime();
    const { room: next } = await updateRoomState(client, current.code, {
      is_playing: !current.is_playing,
      position_seconds: localTime && localTime > 0 ? localTime : expectedPosition(current),
    });
    if (next) applyRoom(next);
    setTick((t) => t + 1);
  }, [applyRoom]);

  const leave = useCallback(async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    const code = roomRef.current?.code;
    clearSaved();
    applyRoom(null);
    try {
      const client = clientRef.current;
      if (client && code && userRef.current.id) await deleteMemberRow(client, code, userRef.current.id);
    } finally {
      leavingRef.current = false;
    }
  }, [applyRoom]);

  if (hidden || !enabled || !room) return null;
  const local = playerApiRef.current?.localPlayback();
  const playing = local ? local.playing : Boolean(room.is_playing);
  const thumb = trackThumb(room);
  const btn =
    "relative grid size-11 place-items-center rounded-full text-cobalt-muted no-underline transition-colors duration-150 hover:bg-cobalt-card hover:text-cobalt-text";
  return (
    <aside
      aria-label="Jam controls"
      className={cn(
        "glass-nav fixed z-40 grid w-[var(--rail-width)] justify-items-center gap-[5px] p-2",
        "top-1/2 right-[var(--rail-offset)] -translate-y-1/2",
        "max-[900px]:top-auto max-[900px]:right-4 max-[900px]:bottom-[calc(var(--dock-height)+var(--dock-offset)+8px+env(safe-area-inset-bottom))] max-[900px]:left-4 max-[900px]:flex max-[900px]:h-16 max-[900px]:w-auto max-[900px]:translate-y-0 max-[900px]:items-center max-[900px]:justify-between max-[900px]:px-3 max-[900px]:py-2",
      )}
    >
      <div className="relative">
        <YouTubePlayer
          room={room}
          mountId="jamBarPlayer"
          variant="mini"
          apiRef={playerApiRef}
          onIntent={(isPlaying, positionSeconds) => {
            const client = clientRef.current;
            const current = roomRef.current;
            if (!client || !current) return;
            void updateRoomState(client, current.code, {
              is_playing: isPlaying,
              position_seconds: positionSeconds,
            }).then(({ room: next }) => {
              if (next) applyRoom(next);
            });
          }}
          onEnded={() => void playNext()}
          onError={() => setTick((t) => t + 1)}
          onLocalState={() => setTick((t) => t + 1)}
          onTick={() => {}}
        />
        {!room.track_url && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center text-cobalt-badge-ink">
            <Music aria-hidden className="size-5" strokeWidth={1.7} />
          </span>
        )}
        {thumb && !room.video_id ? (
          // biome-ignore lint/performance/noImgElement: YouTube thumbnail URLs are not covered by next/image remote patterns
          <img
            src={thumb}
            alt=""
            className="pointer-events-none absolute inset-0 size-11 rounded-full object-cover"
          />
        ) : null}
      </div>
      <div className="grid justify-items-center gap-[5px] max-[900px]:flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-jam-toggle
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => void togglePlay()}
              className={cn(
                btn,
                "bg-cobalt-badge text-cobalt-badge-ink hover:bg-cobalt-badge hover:text-cobalt-badge-ink",
              )}
            >
              {playing ? (
                <Pause aria-hidden className="size-5" strokeWidth={1.7} />
              ) : (
                <Play aria-hidden className="size-5" strokeWidth={1.7} />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-[900px]:hidden">
            {playing ? "Pause" : "Play"}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-jam-next
              aria-label="Next"
              onClick={() => void playNext()}
              className={btn}
            >
              <SkipForward aria-hidden className="size-5" strokeWidth={1.7} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-[900px]:hidden">
            Next
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Link href={`/listen?room=${room.code}`} aria-label="Open room" className={btn}>
              <Music aria-hidden className="size-5" strokeWidth={1.7} />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-[900px]:hidden">
            Open room
          </TooltipContent>
        </Tooltip>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Leave"
            onClick={() => void leave()}
            className={cn(btn, "text-cobalt-error hover:text-cobalt-error")}
          >
            <LogOut aria-hidden className="size-5" strokeWidth={1.7} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="left" className="max-[900px]:hidden">
          Leave
        </TooltipContent>
      </Tooltip>
    </aside>
  );
}
