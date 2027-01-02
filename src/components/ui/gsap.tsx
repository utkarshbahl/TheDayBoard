"use client";

/**
 * Central GSAP + SplitType system — the one place both run, uniformly
 * sitewide: every page heading (h1) splits into letters with SplitType
 * and rises in letter by letter, every section heading (h2) reveals
 * on scroll via ScrollTrigger. GSAP itself is dynamic-imported after
 * the browser is idle, so it never blocks first paint or loading.
 * Reduced-motion users get no animation at all. Transform/opacity
 * only, so glass blur never repaints.
 */
import { usePathname } from "next/navigation";
import * as React from "react";

export const GSAP = {
  headingSeconds: 0.7,
  sectionSeconds: 0.65,
  risePx: 28,
  charStaggerSeconds: 0.035,
  ease: "power3.out",
} as const;

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 600 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 350);
  return () => window.clearTimeout(id);
}

export function GsapSitewide() {
  const pathname = usePathname();

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname re-runs heading animation per route
  React.useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let revert: (() => void) | undefined;

    const cancelIdle = whenIdle(() => {
      void (async () => {
        const [{ gsap }, { ScrollTrigger }, { default: SplitType }] = await Promise.all([
          import("gsap"),
          import("gsap/ScrollTrigger"),
          import("split-type"),
        ]);
        if (cancelled) return;
        gsap.registerPlugin(ScrollTrigger);
        const ctx = gsap.context(() => {
          // Uniform page heading entrance on every route: SplitType
          // letters rise in sequence, then the split is reverted so
          // the heading DOM/accessibility tree is exactly as authored.
          gsap.utils.toArray<HTMLElement>("h1:not(.sr-only)").forEach((heading) => {
            // Headings with a Rough Notation annotation rise whole:
            // SplitType's revert rewrites heading HTML, which would
            // wipe or duplicate the annotation SVG (2027-01-02).
            if (heading.querySelector("[data-annotate]")) {
              gsap.from(heading, {
                y: GSAP.risePx,
                opacity: 0,
                duration: GSAP.headingSeconds,
                ease: GSAP.ease,
                clearProps: "transform,opacity",
              });
              return;
            }
            const split = new SplitType(heading, { types: "words,chars" });
            const targets = split.chars?.length ? split.chars : [heading];
            gsap.from(targets, {
              y: GSAP.risePx,
              opacity: 0,
              duration: GSAP.headingSeconds,
              ease: GSAP.ease,
              stagger: GSAP.charStaggerSeconds,
              clearProps: "transform,opacity",
              onComplete: () => split.revert(),
            });
          });
          // Parallax depth (existing GSAP/ScrollTrigger system, no
          // second parallax library): [data-parallax] layers drift
          // slower than scroll — hero backdrop, section bands.
          gsap.utils.toArray<HTMLElement>("[data-parallax]").forEach((layer) => {
            const depth = Number(layer.dataset.parallax || 40);
            gsap.fromTo(
              layer,
              { y: -depth },
              {
                y: depth,
                ease: "none",
                scrollTrigger: {
                  trigger: layer.parentElement ?? layer,
                  start: "top bottom",
                  end: "bottom top",
                  scrub: true,
                },
              },
            );
          });
          // Uniform section-heading reveal as each scrolls into view.
          gsap.utils.toArray<HTMLElement>("h2").forEach((heading) => {
            gsap.from(heading, {
              y: GSAP.risePx,
              opacity: 0,
              duration: GSAP.sectionSeconds,
              ease: GSAP.ease,
              clearProps: "transform,opacity",
              scrollTrigger: { trigger: heading, start: "top 92%", once: true },
            });
          });
        });
        revert = () => ctx.revert();
      })();
    });

    return () => {
      cancelled = true;
      cancelIdle();
      revert?.();
    };
  }, [pathname]);

  return null;
}
