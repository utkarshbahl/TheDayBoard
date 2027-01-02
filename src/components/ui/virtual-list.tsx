"use client";

// Central virtualised list (TanStack Virtual, window scroll):
// only visible rows mount, but the PAGE scrolls — never a nested
// scroll container (2027-01-02: no scroll inside scroll anywhere).
import { useWindowVirtualizer } from "@tanstack/react-virtual";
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
  const listRef = React.useRef<HTMLUListElement | null>(null);
  const [scrollMargin, setScrollMargin] = React.useState(0);
  React.useLayoutEffect(() => {
    const measure = () => {
      if (listRef.current) {
        setScrollMargin(listRef.current.getBoundingClientRect().top + window.scrollY);
      }
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => estimateSize,
    overscan,
    scrollMargin,
    getItemKey: (index) => getKey(items[index], index),
  });

  return (
    <ul ref={listRef} aria-label={ariaLabel} className={cn("m-0 list-none p-0", className)}>
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => (
          <li
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${row.start - scrollMargin}px)` }}
          >
            {renderItem(items[row.index], row.index)}
          </li>
        ))}
      </div>
    </ul>
  );
}
