"use client";

import type * as React from "react";
/**
 * Central Masonry grid (react-masonry-css) for variable-height card
 * surfaces (Lost & Found listings, where description lengths differ).
 * Full width, same gap token as every other grid; equal-height
 * surfaces (Clubs, Games) keep their uniform grids on purpose.
 */
import Masonry from "react-masonry-css";

export function MasonryGrid({
  children,
  className,
  ariaLabel,
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <Masonry
      breakpointCols={{ default: 3, 1100: 2, 700: 1 }}
      className={`masonry-grid ${className ?? ""}`}
      columnClassName="masonry-grid-column"
      aria-label={ariaLabel}
    >
      {children}
    </Masonry>
  );
}
