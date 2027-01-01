"use client";

/**
 * Central GSAP system — the one place GSAP runs, uniformly sitewide:
 * every page heading (h1) rises in, every section heading (h2) reveals
 * on scroll via ScrollTrigger. GSAP itself is dynamic-imported after
 * the browser is idle, so it never blocks first paint or loading.
 * Reduced-motion users get no animation at all. Transform/opacity
 * only, so glass blur never repaints.
 */
import { usePathname } from "next/navigation";
import * as React from "react";

export const GSAP = {
  headingSeconds: 0.55,
  sectionSeconds: 0.5,
  risePx: 14,
  ease: "power3.out",
} as const;

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 1500 });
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
        const [{ gsap }, { ScrollTrigger }] = await Promise.all([
          import("gsap"),
          import("gsap/ScrollTrigger"),
        ]);
        if (cancelled) return;
        gsap.registerPlugin(ScrollTrigger);
        const ctx = gsap.context(() => {
          // Uniform page heading entrance on every route.
          gsap.from("h1:not(.sr-only)", {
            y: GSAP.risePx,
            opacity: 0,
            duration: GSAP.headingSeconds,
            ease: GSAP.ease,
            clearProps: "transform,opacity",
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
