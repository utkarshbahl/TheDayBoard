"use client";

/**
 * Central Rough Notation system: hand-drawn underline/highlight/box
 * on key words, stats and statuses. The library is dynamic-imported
 * when the element first scrolls into view, colour comes from the
 * central Cobalt tokens, and reduced-motion users get the finished
 * mark with no drawing animation. One component, used everywhere a
 * key word deserves emphasis — never per-page copies.
 */
import * as React from "react";

import { cn } from "@/lib/utils";

type AnnotateKind = "underline" | "highlight" | "box" | "circle";

export function Annotate({
  children,
  kind = "underline",
  className,
}: {
  children: React.ReactNode;
  kind?: AnnotateKind;
  className?: string;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let annotation: { show: () => void; remove: () => void } | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void (async () => {
          const { annotate } = await import("rough-notation");
          if (cancelled || !ref.current) return;
          const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          const colour =
            getComputedStyle(document.documentElement).getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
          annotation = annotate(ref.current, {
            type: kind,
            color: colour,
            strokeWidth: kind === "highlight" ? 1 : 2,
            padding: kind === "highlight" ? 2 : 4,
            iterations: 2,
            multiline: true,
            animate: !reduce,
            animationDuration: 700,
          });
          annotation.show();
        })();
      },
      { threshold: 0.4 },
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
      annotation?.remove();
    };
  }, [kind]);

  return (
    <span ref={ref} className={cn("inline-block", className)}>
      {children}
    </span>
  );
}
