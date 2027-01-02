"use client";

/**
 * Central Rough Notation system: hand-drawn underline/highlight/box
 * on key words, stats and statuses. The library is dynamic-imported
 * when the element first scrolls into view, colour comes from the
 * central Cobalt tokens, and reduced-motion users get the finished
 * mark with no drawing animation. One component, used everywhere a
 * key word deserves emphasis — never per-page copies.
 *
 * Anchoring (2027-01-02 glitch): Rough Notation inserts its SVG as an
 * absolutely-positioned sibling (top/left 0). Without a positioned
 * ancestor it anchors to the nearest transformed ancestor — the
 * Motion page transition — and jumps to the top of the document the
 * moment that transform ends. The relative wrapper below is that
 * ancestor, so the mark is anchored to the word itself and moves
 * with it through transitions, scroll, resize and layout shifts.
 * The GSAP heading system likewise never SplitTypes a heading that
 * contains an annotation, because SplitType's revert rewrites the
 * heading HTML and would wipe/duplicate the annotation SVG.
 */
import * as React from "react";

import { cn } from "@/lib/utils";

type AnnotateKind = "underline" | "highlight" | "box" | "circle";

function cobaltColour(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
}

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
    let annotation: { show: () => void; remove: () => void; color?: string } | undefined;
    let themeObserver: MutationObserver | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void (async () => {
          const [{ annotate }] = await Promise.all([import("rough-notation"), document.fonts.ready]);
          if (cancelled || !ref.current) return;
          const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          annotation = annotate(ref.current, {
            type: kind,
            color: cobaltColour(),
            strokeWidth: kind === "highlight" ? 1 : 2,
            // Underline: negative bottom padding pulls the mark tight
            // under the word (rect bottom + padding) so it never
            // crosses the text below the heading.
            padding: kind === "underline" ? [0, 2, -4, 2] : 2,
            iterations: 2,
            multiline: true,
            animate: !reduce,
            animationDuration: 700,
          });
          annotation.show();
          // Keep the mark on-token when the theme flips light/dusk.
          themeObserver = new MutationObserver(() => {
            const current = annotation;
            if (current) current.color = cobaltColour();
          });
          themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["data-theme"],
          });
        })();
      },
      { threshold: 0.4 },
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
      themeObserver?.disconnect();
      annotation?.remove();
    };
  }, [kind]);

  return (
    <span data-annotate className={cn("relative inline-block", className)}>
      <span ref={ref}>{children}</span>
    </span>
  );
}
