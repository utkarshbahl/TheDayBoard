"use client";

/**
 * Central AutoAnimate list: filtering, reordering or updating a list
 * animates items smoothly instead of jumping. Enhances the existing
 * grids/lists (Clubs, Placements, Lost, Games, Jam queue) — one
 * wrapper, same timing everywhere, reduced-motion respected by the
 * library's own check plus our duration token.
 *
 * The library is dynamic-imported after mount (2027-01-02 first-load
 * trim): the list itself renders immediately with identical markup,
 * animation attaches as soon as the chunk lands.
 */
import * as React from "react";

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
  const parentRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    if (!parentRef.current) return;
    let cancelled = false;
    let controller: { destroy?: () => void; disable: () => void } | undefined;
    void import("@formkit/auto-animate").then(({ default: autoAnimate }) => {
      if (cancelled || !parentRef.current) return;
      controller = autoAnimate(parentRef.current, {
        duration: 320,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      });
    });
    return () => {
      cancelled = true;
      if (controller?.destroy) controller.destroy();
      else controller?.disable();
    };
  }, []);

  return (
    <Tag ref={parentRef as never} className={className} {...props}>
      {children}
    </Tag>
  );
}
