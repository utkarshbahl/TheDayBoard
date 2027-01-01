"use client";

// Central virtualised list (TanStack Virtual): only visible rows
// mount, so long leaderboards / user lists stay smooth. One place
// owns the scroll container + row positioning for every caller.
import { useVirtualizer } from "@tanstack/react-virtual";
import * as React from "react";

import { cn } from "@/lib/utils";

export function VirtualList<T>({
  items,
  estimateSize,
  getKey,
  renderItem,
  className,
  overscan = 8,
  ariaLabel,
}: {
  items: readonly T[];
  estimateSize: number;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
  className?: string;
  overscan?: number;
  ariaLabel?: string;
}) {
  const scrollRef = React.useRef<HTMLUListElement | null>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    overscan,
    getItemKey: (index) => getKey(items[index], index),
  });

  return (
    <ul ref={scrollRef} aria-label={ariaLabel} className={cn("m-0 list-none overflow-y-auto p-0", className)}>
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => (
          <li
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${row.start}px)` }}
          >
            {renderItem(items[row.index], row.index)}
          </li>
        ))}
      </div>
    </ul>
  );
}
