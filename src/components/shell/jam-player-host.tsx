"use client";

// Persistent Jam player host: mounted once in the app shell, it
// owns the single YouTube iframe for the whole session. It is
// fixed-positioned over the Jam page slot on /listen and over the
// handy-bar slot elsewhere (circular artwork); the iframe node
// itself never moves in the DOM, so navigation cannot rebuffer it.
import { useEffect, useState } from "react";
import { YouTubePlayer } from "@/components/jam/youtube-player";
import { JAM_PLAYER_SLOTS, jamPlayerApiRef, useJamPlayerStore } from "@/lib/store/jam-player";
import { cn } from "@/lib/utils";

interface SlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
  mini: boolean;
}

function readSlot(): SlotRect | null {
  const page = document.getElementById(JAM_PLAYER_SLOTS.page);
  const pageRect = page?.getBoundingClientRect();
  if (page && pageRect && pageRect.width >= 2 && pageRect.height >= 2) {
    return {
      left: pageRect.left,
      top: pageRect.top,
      width: pageRect.width,
      height: pageRect.height,
      mini: false,
    };
  }
  const mini = document.getElementById(JAM_PLAYER_SLOTS.mini);
  if (!mini) return null;
  const r = mini.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height, mini: true };
}

export function JamPlayerHost() {
  const room = useJamPlayerStore((s) => s.room);
  const [rect, setRect] = useState<SlotRect | null>(null);
  const active = Boolean(room?.track_url && room?.video_id);

  // Track the slot every frame while active: scroll, resize, route
  // change and layout shifts all move the slot, not the iframe.
  useEffect(() => {
    if (!active) {
      setRect(null);
      return;
    }
    let raf = 0;
    const loop = () => {
      const next = readSlot();
      setRect((prev) => {
        // No slot (route transition, bar hidden): hide, never leave
        // the iframe floating at its last rectangle.
        if (!next || !prev) return next;
        const moved =
          Math.abs(next.left - prev.left) > 0.5 ||
          Math.abs(next.top - prev.top) > 0.5 ||
          Math.abs(next.width - prev.width) > 0.5 ||
          Math.abs(next.height - prev.height) > 0.5 ||
          next.mini !== prev.mini;
        return moved ? next : prev;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  if (!active || !room) return null;
  const handlers = () => useJamPlayerStore.getState().handlers;
  const mini = rect?.mini ?? true;
  return (
    <div
      aria-hidden={mini}
      className={cn(
        "fixed overflow-hidden bg-cobalt-inner",
        mini
          ? "z-[var(--z-nav-menu)] rounded-full shadow-depth-inner [&_iframe]:pointer-events-none [&_iframe]:absolute [&_iframe]:top-1/2 [&_iframe]:left-1/2 [&_iframe]:h-full [&_iframe]:w-[var(--media-cover-width)] [&_iframe]:max-w-none [&_iframe]:-translate-x-1/2 [&_iframe]:-translate-y-1/2 [&_iframe]:border-0"
          : "z-[var(--z-sticky)] rounded-[var(--radius)] border border-border shadow-depth-inner [&_iframe]:h-full [&_iframe]:w-full [&_iframe]:border-0",
      )}
      style={
        rect
          ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          : { left: -2, top: -2, width: 1, height: 1, opacity: 0, pointerEvents: "none" }
      }
    >
      <YouTubePlayer
        room={room}
        mountId="jamPersistentPlayer"
        apiRef={jamPlayerApiRef}
        onIntent={(isPlaying, positionSeconds) => handlers()?.onIntent(isPlaying, positionSeconds)}
        onEnded={() => handlers()?.onEnded()}
        onError={() => handlers()?.onError()}
        onLocalState={() => handlers()?.onLocalState()}
        onTick={() => handlers()?.onTick()}
      />
    </div>
  );
}
