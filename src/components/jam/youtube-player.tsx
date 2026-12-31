"use client";

// YouTube IFrame player + room sync (legacy listen.js player half).
// The room row is the truth; this device applies it and never writes
// echoes back: applyingRemoteUntil is a deadline, playerSettled
// means this player actually reached the room position/state, and
// loadedVideoKey stops re-renders reloading the playing video.
// Auto-sync only — drift/state mismatch re-seeks automatically,
// there is no Sync button. Keeps playing on tab switch as far as
// the browser allows (visibility re-assert + Media Session); a
// full route change unmounts the player, so the saved room code
// auto-rejoins on return (shell mini-player is outside this page).
import { useEffect, useRef } from "react";
import { expectedPosition, JAM, JAM_EXTERNAL, type JamRoom, trackTitle } from "@/lib/data/jam";

interface YtPlayer {
  destroy(): void;
  loadVideoById(opts: { videoId: string; startSeconds: number }): void;
  cueVideoById(opts: { videoId: string; startSeconds: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData(): { video_id?: string };
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
}

interface YtNamespace {
  Player: new (
    elementId: string,
    opts: {
      width: string;
      height: string;
      playerVars: Record<string, number>;
      events: {
        onReady: () => void;
        onError: () => void;
        onStateChange: (event: { data: number }) => void;
      };
    },
  ) => YtPlayer;
  PlayerState: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface JamPlayerApi {
  syncPlayer(force?: boolean): void;
  localPlayback(): { playing: boolean; matchesRoom: boolean };
  currentTime(): number | null;
  duration(): number;
}

interface Props {
  room: JamRoom;
  /** DOM id for the player mount (handy bar uses its own). */
  mountId?: string;
  /** Mini = circular zoomed artwork in the shell handy bar. */
  variant?: "page" | "mini";
  apiRef: React.MutableRefObject<JamPlayerApi | null>;
  /** Genuine local play/pause intent (settled player contradicting room). */
  onIntent(isPlaying: boolean, positionSeconds: number): void;
  onEnded(): void;
  onError(): void;
  /** Local label refresh (Playing/Paused on this device). */
  onLocalState(): void;
  /** Drift tick: parent re-checks auto-sync / sleep timer / clock. */
  onTick(): void;
}

let youtubeApiRequested = false;

export function YouTubePlayer({
  room,
  mountId = "jamPlayer",
  variant = "page",
  apiRef,
  onIntent,
  onEnded,
  onError,
  onLocalState,
  onTick,
}: Props) {
  const roomRef = useRef(room);
  roomRef.current = room;
  const callbacksRef = useRef({ onIntent, onEnded, onError, onLocalState, onTick });
  callbacksRef.current = { onIntent, onEnded, onError, onLocalState, onTick };

  const stateRef = useRef({
    player: null as YtPlayer | null,
    ready: false,
    loadedVideoKey: null as string | null,
    settled: false,
    applyingRemoteUntil: 0,
    lastSeekAt: 0,
    lastPlayCommandAt: 0,
    lastCommandRoomPlaying: null as boolean | null,
    lastLoadAttemptKey: null as string | null,
    lastLoadAttemptAt: 0,
    gestureSeen: false,
    audibleConfirmed: false,
    mutedResume: false,
    unmuteBlocked: false,
    lastRecoveryAt: 0,
    endedKey: null as string | null,
  });

  useEffect(() => {
    const s = stateRef.current;
    const cb = () => callbacksRef.current;
    const currentRoom = () => roomRef.current;
    const videoKey = () => {
      const r = currentRoom();
      return r.video_id ? `${r.code}|${r.video_id}` : null;
    };
    const markApplying = (ms: number = JAM.applyingMs) => {
      s.applyingRemoteUntil = Math.max(s.applyingRemoteUntil, Date.now() + ms);
    };
    const playerMuted = () => {
      try {
        return Boolean(s.player?.isMuted());
      } catch {
        return false;
      }
    };
    const coarsePointer = () => Boolean(window.matchMedia?.(JAM.touchPointerQuery).matches);

    function markAudible() {
      s.audibleConfirmed = true;
      s.mutedResume = false;
      s.unmuteBlocked = false;
    }
    function prepareAudio(force = false, mutedOnly = false) {
      if (!s.player) return;
      // Mobile autoplay resume: play muted first (allowed inline),
      // then try to unmute; the first tap restores sound. Until
      // sound is confirmed a local pause is the browser blocking
      // autoplay — never room intent.
      if (mutedOnly || (coarsePointer() && !s.gestureSeen && !force)) {
        s.mutedResume = true;
        try {
          s.player.mute();
        } catch {
          /* player not ready */
        }
      } else {
        try {
          s.player.unMute();
          s.player.setVolume(100);
        } catch {
          /* player not ready */
        }
        if (!playerMuted()) markAudible();
      }
    }
    function tryUnmute() {
      if (!s.player || s.gestureSeen) return;
      try {
        s.player.unMute();
        s.player.setVolume(100);
      } catch {
        /* player not ready */
      }
      window.setTimeout(() => {
        if (!s.player || s.gestureSeen) return;
        if (!playerMuted() && currentRoom().is_playing) markAudible();
        else if (currentRoom().is_playing) s.unmuteBlocked = true;
        cb().onLocalState();
      }, 700);
    }
    function resumeAudibleInGesture() {
      if (s.gestureSeen) return;
      s.gestureSeen = true;
      const r = currentRoom();
      if (r.is_playing && r.track_url && (s.mutedResume || s.unmuteBlocked || playerMuted())) {
        prepareAudio(true);
        s.player?.playVideo();
        markAudible();
        cb().onLocalState();
      }
    }
    const onFirstGesture = (event: Event) => {
      const target = event.target as HTMLElement | null;
      // The toggle tap itself resumes via togglePlay; resuming here
      // too would make Play-then-Pause in one tap.
      if (target?.closest?.("[data-jam-toggle],[data-jam-next],[data-jam-vote-skip]")) return;
      resumeAudibleInGesture();
    };
    document.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
    document.addEventListener("keydown", onFirstGesture, { capture: true });

    function loadVideo(force = false) {
      const r = currentRoom();
      if (!s.ready || !s.player || !r.video_id) return;
      if (s.loadedVideoKey === videoKey()) return;
      if (
        !force &&
        s.lastLoadAttemptKey === videoKey() &&
        Date.now() - s.lastLoadAttemptAt < JAM.playerErrorRetryMs
      )
        return;
      s.lastLoadAttemptKey = videoKey();
      s.lastLoadAttemptAt = Date.now();
      s.loadedVideoKey = videoKey();
      s.settled = false;
      markApplying(JAM.playerSettleGraceMs);
      if (r.is_playing) {
        prepareAudio(force);
        s.player.loadVideoById({ videoId: r.video_id, startSeconds: expectedPosition(r) });
      } else {
        s.player.cueVideoById({ videoId: r.video_id, startSeconds: r.position_seconds || 0 });
      }
    }

    function syncPlayer(force = false) {
      const r = currentRoom();
      if (!s.ready || !s.player) {
        createPlayer();
        return;
      }
      if (s.loadedVideoKey !== videoKey() || s.player.getVideoData?.().video_id !== r.video_id) {
        loadVideo(force);
        return;
      }
      const duration = s.player.getDuration?.() || r.track_duration_seconds || 0;
      const target = duration
        ? Math.min(expectedPosition(r), Math.max(0, duration - 1))
        : expectedPosition(r);
      const drift = Math.abs((s.player.getCurrentTime?.() || 0) - target);
      const states = window.YT?.PlayerState;
      const state = s.player.getPlayerState?.();
      const stateMatches =
        !states ||
        (r.is_playing
          ? state === states.PLAYING || state === states.BUFFERING
          : state === states.PAUSED || state === states.CUED);
      if (stateMatches && drift <= JAM.driftThresholdSeconds) {
        s.settled = true;
        s.applyingRemoteUntil = 0;
        if (s.mutedResume && r.is_playing && !s.gestureSeen) tryUnmute();
        if (!force) return; // already synced: do not poke the player
      }
      // Let buffering finish; seeking a buffering player restarts
      // its buffer. Pausing one is safe, so a room pause applies now.
      const buffering = Boolean(states && (state === states.BUFFERING || state === -1));
      if (buffering && !force && r.is_playing) return;
      const nowMs = Date.now();
      const largeDrift = drift > JAM.largeDriftSeconds;
      const seeking =
        force ||
        (!buffering &&
          drift > JAM.driftThresholdSeconds &&
          (largeDrift || nowMs - s.lastSeekAt >= JAM.seekCooldownMs));
      const commandNeeded = force || !stateMatches;
      // Cooldown only stops repeating the SAME command; a genuine
      // room flip (or ENDED/CUED restart) applies at once.
      const commandAllowed =
        force ||
        r.is_playing !== s.lastCommandRoomPlaying ||
        Boolean(states && (state === states.ENDED || state === states.CUED)) ||
        nowMs - s.lastPlayCommandAt >= JAM.playCommandCooldownMs;
      if (!seeking && !(commandNeeded && commandAllowed)) return;
      markApplying();
      if (seeking) {
        s.lastSeekAt = nowMs;
        s.player.seekTo(target, true);
      }
      if (commandNeeded && commandAllowed) {
        s.lastPlayCommandAt = nowMs;
        s.lastCommandRoomPlaying = r.is_playing;
        if (r.is_playing) {
          prepareAudio(force);
          s.player.playVideo();
        } else s.player.pauseVideo();
      }
      cb().onLocalState();
    }

    function localPlayback(): { playing: boolean; matchesRoom: boolean } {
      const r = currentRoom();
      if (!r.track_url) return { playing: Boolean(r.is_playing), matchesRoom: true };
      if (!s.ready || !window.YT?.PlayerState || s.player?.getVideoData?.().video_id !== r.video_id)
        return { playing: false, matchesRoom: !r.is_playing };
      const state = s.player?.getPlayerState?.();
      const states = window.YT.PlayerState;
      // Muted autoplay resume is not really playing for this device:
      // the toggle must say Play (tap = restore sound), not Pause.
      const playing = (state === states.PLAYING || state === states.BUFFERING) && !s.mutedResume;
      return { playing, matchesRoom: playing === Boolean(r.is_playing) };
    }

    function createPlayer() {
      if (!window.YT?.Player) {
        loadYouTubeApi();
        return;
      }
      const mount = document.getElementById(mountId);
      if (!mount) return;
      if (s.player) {
        // Re-renders must never reload the video already playing.
        if (s.ready && s.loadedVideoKey !== videoKey()) loadVideo();
        return;
      }
      s.player = new window.YT.Player(mountId, {
        width: "100%",
        height: "100%",
        playerVars: { controls: 0, modestbranding: 1, rel: 0, playsinline: 1, disablekb: 1 },
        events: {
          onReady: () => {
            s.ready = true;
            loadVideo();
            cb().onLocalState();
          },
          onError: () => {
            // Embed-restricted/removed: clear the loaded marker so
            // auto-sync can retry, gated by playerErrorRetryMs.
            s.loadedVideoKey = null;
            s.settled = false;
            cb().onError();
            cb().onLocalState();
          },
          onStateChange: (event) => {
            cb().onLocalState();
            const r = currentRoom();
            if (!window.YT?.PlayerState || !s.player) return;
            const states = window.YT.PlayerState;
            if (r.track_url) {
              const current = s.player.getCurrentTime?.() || 0;
              const atRoomPosition = Math.abs(current - expectedPosition(r)) <= JAM.driftThresholdSeconds;
              if (event.data === states.PLAYING && r.is_playing) {
                if (!playerMuted()) markAudible();
                else {
                  s.mutedResume = true;
                  if (!s.gestureSeen) tryUnmute();
                  cb().onLocalState();
                }
                if (atRoomPosition) {
                  s.settled = true;
                  s.applyingRemoteUntil = 0;
                }
                return;
              }
              if (event.data === states.PAUSED && r.is_playing && document.hidden) {
                // Tab switch paused only this device — not intent.
                markApplying();
                if (!atRoomPosition) s.player.seekTo(expectedPosition(r), true);
                s.player.playVideo();
                return;
              }
              if (event.data === states.PAUSED && r.is_playing && !s.audibleConfirmed) {
                // Browser blocked autoplay: resume muted in sync.
                if (!s.gestureSeen && s.mutedResume) s.unmuteBlocked = true;
                if (coarsePointer()) s.mutedResume = true;
                const nowMs = Date.now();
                if (nowMs - s.lastRecoveryAt >= JAM.autoplayRecoveryCooldownMs) {
                  s.lastRecoveryAt = nowMs;
                  s.lastPlayCommandAt = nowMs;
                  s.lastCommandRoomPlaying = true;
                  markApplying();
                  prepareAudio(false, true);
                  if (!atRoomPosition) s.player.seekTo(expectedPosition(r), true);
                  s.player.playVideo();
                }
                cb().onLocalState();
                return;
              }
              if (event.data === states.PLAYING || event.data === states.PAUSED) {
                const matchesRoom = event.data === states.PLAYING ? r.is_playing : !r.is_playing;
                if (matchesRoom) {
                  if (atRoomPosition) {
                    s.settled = true;
                    s.applyingRemoteUntil = 0;
                  }
                  return;
                }
                // Contradicting event: only genuine intent may change
                // the room — settled, outside the grace window, and
                // at the room position.
                if (!s.settled || Date.now() < s.applyingRemoteUntil || !atRoomPosition) {
                  syncPlayer();
                  return;
                }
                cb().onIntent(event.data === states.PLAYING, current);
                return;
              }
            }
            if (event.data !== states.ENDED) return;
            const duration = s.player.getDuration?.() || r.track_duration_seconds || 0;
            // Spurious ENDED far from the end must not skip the room.
            if (!duration || expectedPosition(r) < duration - JAM.driftThresholdSeconds) {
              syncPlayer();
              return;
            }
            const key = `${r.code}|${r.video_id}|${r.state_updated_at}`;
            if (s.endedKey === key) return;
            s.endedKey = key;
            s.player.pauseVideo();
            cb().onEnded();
          },
        },
      });
    }

    function loadYouTubeApi() {
      if (window.YT?.Player) {
        createPlayer();
        return;
      }
      if (youtubeApiRequested) return;
      youtubeApiRequested = true;
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        previous?.();
        createPlayer();
      };
      if (!document.querySelector(`script[src="${JAM_EXTERNAL.youtubeIframeApi}"]`)) {
        const script = document.createElement("script");
        script.src = JAM_EXTERNAL.youtubeIframeApi;
        document.head.append(script);
      }
    }

    apiRef.current = {
      syncPlayer,
      localPlayback,
      currentTime: () =>
        s.ready && s.player?.getVideoData?.().video_id === currentRoom().video_id
          ? (s.player.getCurrentTime?.() ?? null)
          : null,
      duration: () =>
        s.ready && s.player?.getVideoData?.().video_id === currentRoom().video_id
          ? s.player.getDuration?.() || currentRoom().track_duration_seconds || 0
          : currentRoom().track_duration_seconds || 0,
    };

    loadYouTubeApi();
    const driftTimer = window.setInterval(() => {
      syncPlayer();
      cb().onTick();
    }, JAM.driftCheckMs);

    const onVisibility = () => {
      const r = currentRoom();
      if (document.hidden) {
        // Keep playing on tab switch: re-assert play + Media Session.
        if (r.is_playing && r.track_url && s.ready && s.player) {
          try {
            if ("mediaSession" in navigator) {
              navigator.mediaSession.metadata = new MediaMetadata({
                title: trackTitle(r) || "Jam",
                artist: "TheDayBoard Jam",
              });
              navigator.mediaSession.playbackState = "playing";
            }
          } catch {
            /* media session unavailable */
          }
          s.player.playVideo();
        }
        return;
      }
      if (r.is_playing && r.track_url && !localPlayback().playing) syncPlayer();
      cb().onTick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(driftTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pointerdown", onFirstGesture, { capture: true });
      document.removeEventListener("keydown", onFirstGesture, { capture: true });
      apiRef.current = null;
      const old = s.player;
      s.player = null;
      s.ready = false;
      s.loadedVideoKey = null;
      s.settled = false;
      try {
        old?.destroy();
      } catch {
        /* player already gone */
      }
    };
    // Mount once; room changes flow via refs.
  }, [apiRef, mountId]);

  // Room playback changed (realtime or own write): apply to player.
  const roomSignature = `${room.code}|${room.video_id ?? ""}|${room.track_url ?? ""}|${room.is_playing}|${room.position_seconds ?? ""}|${room.state_updated_at}`;
  const lastSignatureRef = useRef("");
  const lastVideoRef = useRef("");
  useEffect(() => {
    if (lastSignatureRef.current === roomSignature) return;
    lastSignatureRef.current = roomSignature;
    const videoKey = `${room.video_id ?? ""}|${room.track_url ?? ""}`;
    const videoChanged = lastVideoRef.current !== videoKey;
    lastVideoRef.current = videoKey;
    apiRef.current?.syncPlayer(videoChanged && room.position_seconds === 0);
  }, [roomSignature, room.position_seconds, room.video_id, room.track_url, apiRef]);

  if (variant === "mini") {
    // Circular artwork: zoom the 16:9 iframe to cover the circle,
    // centred, sides cropped (legacy .jam-bar-art rule).
    return (
      <div className="relative size-11 shrink-0 overflow-hidden rounded-full bg-cobalt-badge text-cobalt-badge-ink shadow-depth-inner [&_iframe]:pointer-events-none [&_iframe]:absolute [&_iframe]:top-1/2 [&_iframe]:left-1/2 [&_iframe]:h-11 [&_iframe]:w-[calc(44px*16/9)] [&_iframe]:max-w-none [&_iframe]:-translate-x-1/2 [&_iframe]:-translate-y-1/2 [&_iframe]:border-0">
        <div id={mountId} className="absolute inset-0" />
      </div>
    );
  }
  return (
    <div className="aspect-video w-full overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner [&_iframe]:h-full [&_iframe]:w-full">
      <div id={mountId} className="h-full w-full" />
    </div>
  );
}
