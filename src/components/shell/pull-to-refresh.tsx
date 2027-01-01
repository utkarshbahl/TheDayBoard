"use client";

// Pull-to-refresh for touch devices: pull down from the very top
// to refetch live data in place (TanStack invalidation keeps the
// current content on screen) plus a router refresh for server
// parts. Never hijacks scrolling mid-page, an open dialog
// (scroll-locked body) or the on-screen keyboard.
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { cn } from "@/lib/utils";

export const PULL_THRESHOLD_PX = 72;
const PULL_MAX_PX = 120;

/** Resistance curve + release state for a raw pull distance. */
export function pullState(rawDy: number): { distance: number; ready: boolean } {
  const distance = Math.max(0, Math.min(PULL_MAX_PX, rawDy * 0.5));
  return { distance, ready: distance >= PULL_THRESHOLD_PX };
}

export function PullToRefresh() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [distance, setDistance] = React.useState(0);
  const [refreshing, setRefreshing] = React.useState(false);
  const startY = React.useRef<number | null>(null);
  const distanceRef = React.useRef(0);

  React.useEffect(() => {
    const blocked = () =>
      document.body.hasAttribute("data-scroll-locked") ||
      document.documentElement.classList.contains("keyboard-open");

    const onTouchStart = (event: TouchEvent) => {
      startY.current =
        window.scrollY <= 0 && event.touches.length === 1 && !blocked() ? event.touches[0].clientY : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (startY.current === null || event.touches.length !== 1) return;
      const dy = event.touches[0].clientY - startY.current;
      if (dy <= 0 || window.scrollY > 0) {
        distanceRef.current = 0;
        setDistance(0);
        return;
      }
      // We own this gesture now; stop the browser's own overscroll.
      event.preventDefault();
      const next = pullState(dy).distance;
      distanceRef.current = next;
      setDistance(next);
    };
    const onTouchEnd = () => {
      const shouldRefresh = pullState(distanceRef.current * 2).ready;
      startY.current = null;
      distanceRef.current = 0;
      setDistance(0);
      if (!shouldRefresh) return;
      setRefreshing(true);
      router.refresh();
      void queryClient.invalidateQueries().finally(() => setRefreshing(false));
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    document.addEventListener("touchend", onTouchEnd, { passive: true });
    document.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [queryClient, router]);

  const visible = refreshing || distance > 8;
  const ready = pullState(distance * 2).ready;
  return (
    <div
      aria-hidden={!visible}
      className={cn(
        "pointer-events-none fixed top-[calc(var(--safe-top)+var(--space-md))] left-1/2 z-[var(--z-overlay)] -translate-x-1/2 transition-opacity duration-[var(--motion-fast)] motion-reduce:transition-none",
        visible ? "opacity-100" : "opacity-0",
      )}
      style={{ transform: `translate(-50%, ${refreshing ? 0 : Math.max(0, distance - 24)}px)` }}
    >
      <span className="glass flex items-center gap-2 rounded-full border border-border px-4 py-2 text-[length:var(--type-meta)] font-extrabold shadow-depth-raised">
        <RefreshCw
          aria-hidden
          className={cn(
            "size-[var(--dimension-icon-sm)] text-cobalt-cta transition-transform duration-[var(--motion-fast)] motion-reduce:transition-none",
            refreshing && "animate-spin motion-reduce:animate-none",
            !refreshing && ready && "rotate-180",
          )}
        />
        <span role="status">
          {refreshing ? "Refreshing…" : ready ? "Release to refresh" : "Pull to refresh"}
        </span>
      </span>
    </div>
  );
}
