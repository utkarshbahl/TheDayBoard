"use client";

import { cn } from "@/lib/utils";

/**
 * Central subtle skeleton: a quiet muted block, gently pulsing
 * (still under prefers-reduced-motion). Only for first-load gaps
 * where no cached/previous content exists — refreshes keep the old
 * content visible instead (refresh-in-place contract). Decorative:
 * the surrounding region carries the loading announcement.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "block animate-pulse rounded-[var(--radius-inner)] bg-[color-mix(in_srgb,var(--cobalt-muted)_18%,transparent)] motion-reduce:animate-none",
        className,
      )}
    />
  );
}

/** Card-shaped skeleton matching the Home dashboard card layout. */
export function CardSkeleton({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("flex flex-col gap-2", className)}>
      <Skeleton className="h-[var(--space-lg)] w-2/5 rounded-full" />
      <Skeleton className="h-[var(--space-4xl)] w-3/4" />
      <Skeleton className="h-[var(--space-xl)] w-full" />
    </span>
  );
}
