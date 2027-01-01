"use client";

// Central Jam player state (Zustand): ONE shell-owned YouTube
// player survives route changes. The Jam page and the handy bar
// publish the room + handlers here and render empty slots; the
// host positions the single iframe over whichever slot exists, so
// crossing the /listen boundary never unmounts/rebuffers it.
import { create } from "zustand";
import type { JamPlayerApi } from "@/components/jam/youtube-player";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import type { JamRoom } from "@/lib/data/jam";

export const JAM_PLAYER_SLOTS = {
  page: "jam-player-slot-page",
  mini: "jam-player-slot-mini",
} as const;

export interface JamPlayerHandlers {
  onIntent(isPlaying: boolean, positionSeconds: number): void;
  onEnded(): void;
  onError(): void;
  onLocalState(): void;
  onTick(): void;
}

/** Shared player API handle: page + handy bar read the same player. */
export const jamPlayerApiRef: { current: JamPlayerApi | null } = { current: null };

interface JamPlayerState {
  room: JamRoom | null;
  handlers: JamPlayerHandlers | null;
  publishRoom(room: JamRoom | null): void;
  publishHandlers(handlers: JamPlayerHandlers): void;
  clear(): void;
}

/** Sign-out / leave: stop the persistent player AND drop the saved
 * room, so the next user on this device never inherits playback. */
export function clearJamPlayerSession(): void {
  useJamPlayerStore.getState().clear();
  try {
    sessionStorage.removeItem(STORAGE_KEYS.jamRoom);
    sessionStorage.removeItem(STORAGE_KEYS.jamRoomState);
  } catch {
    /* storage unavailable */
  }
}

export const useJamPlayerStore = create<JamPlayerState>()((set) => ({
  room: null,
  handlers: null,
  publishRoom: (room) => set({ room }),
  publishHandlers: (handlers) => set({ handlers }),
  clear: () => set({ room: null, handlers: null }),
}));
