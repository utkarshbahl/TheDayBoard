"use client";

/**
 * Central AutoAnimate list: filtering, reordering or updating a list
 * animates items smoothly instead of jumping. Enhances the existing
 * grids/lists (Clubs, Placements, Lost, Games, Jam queue) — one
 * wrapper, same timing everywhere, reduced-motion respected by the
 * library's own check plus our duration token.
 */
import { useAutoAnimate } from "@formkit/auto-animate/react";
import type * as React from "react";

export function AnimatedList({
  children,
  className,
  as: Tag = "div",
  ...props
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "section" | "ul" | "ol";
} & React.HTMLAttributes<HTMLElement>) {
  const [parent] = useAutoAnimate<HTMLElement>({ duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  return (
    <Tag ref={parent as never} className={className} {...props}>
      {children}
    </Tag>
  );
}
