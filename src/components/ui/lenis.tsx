"use client";

/**
 * Central Lenis smooth scroll — the one place Lenis runs, uniformly
 * sitewide (every route, mounted once in the app shell).
 *
 * Lazy by design so loading never slows: Lenis itself is
 * dynamic-imported after the browser is idle, in its own chunk.
 * Wheel/trackpad only — touch keeps native scrolling (pull-to-refresh
 * and phone feel unchanged). Reduced-motion users get native scroll.
 * Stops while any popup/menu scroll-lock is active, so popups never
 * scroll the page behind them and sticky nav stays put.
 */
import * as React from "react";

export const LENIS = {
  lerp: 0.11,
  wheelMultiplier: 1,
} as const;

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 1500 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 350);
  return () => window.clearTimeout(id);
}

export function SmoothScroll() {
  React.useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;

    const cancelIdle = whenIdle(() => {
      void (async () => {
        const { default: Lenis } = await import("lenis");
        if (cancelled) return;
        const lenis = new Lenis({
          lerp: LENIS.lerp,
          wheelMultiplier: LENIS.wheelMultiplier,
          smoothWheel: true,
          syncTouch: false,
        });
        let raf = 0;
        const loop = (time: number) => {
          lenis.raf(time);
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);

        // Popup/menu scroll lock (central scroll-lock + Radix) wins:
        // pause Lenis while locked, resume when the last popup closes.
        const syncLock = () => {
          const locked =
            document.documentElement.style.overflow === "hidden" ||
            document.body.hasAttribute("data-scroll-locked") ||
            document.body.classList.contains("scroll-locked");
          if (locked) lenis.stop();
          else lenis.start();
        };
        syncLock();
        const observer = new MutationObserver(syncLock);
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["style"],
        });
        observer.observe(document.body, {
          attributes: true,
          attributeFilter: ["style", "class", "data-scroll-locked"],
        });

        destroy = () => {
          observer.disconnect();
          cancelAnimationFrame(raf);
          lenis.destroy();
        };
      })();
    });

    return () => {
      cancelled = true;
      cancelIdle();
      destroy?.();
    };
  }, []);

  return null;
}
