"use client";

/**
 * Central sitewide enhancements, enhancing existing systems:
 * - Tilt (vanilla-tilt, idle-imported): every glass card tilts a
 *   little toward the cursor — hover-capable fine pointers only, so
 *   phones never get sticky hover or jank. Enhances the central
 *   Card hover lift; no second card system.
 * - View Transitions: same-origin navigation morphs between pages
 *   where the browser supports it, falling back to the existing
 *   Motion page transition everywhere else. No navigation/session
 *   behaviour changes — same links, same router.
 * Reduced-motion users get neither.
 */
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function SitewideEnhancements() {
  const pathname = usePathname();
  const router = useRouter();

  // Card tilt, re-scanned per route (cards mount per page).
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname re-scans cards per route
  React.useEffect(() => {
    if (reducedMotion()) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    const start = () => {
      void (async () => {
        const { default: VanillaTilt } = await import("vanilla-tilt");
        if (cancelled) return;
        // Small individual cards only: page-shell/biggest bubbles
        // (Jam room, section containers) must never wobble on click
        // or hover — exclude large surfaces and any card that
        // contains another card.
        const cards = Array.from(document.querySelectorAll<HTMLElement>(".glass-card")).filter(
          (card) => {
            const rect = card.getBoundingClientRect();
            return (
              rect.width <= 560 &&
              rect.height <= 440 &&
              !card.querySelector(".glass-card") &&
              !card.closest("main, section")?.classList.contains("wrap")
            );
          },
        );
        if (!cards.length) return;
        // No tilt delay: speed/transition easing made every hover
        // feel laggy (350ms ease chasing the cursor). Instant
        // transform response, tiny enter/leave ease only via speed.
        VanillaTilt.init(cards, {
          max: 4,
          speed: 120,
          scale: 1.01,
          glare: false,
          perspective: 1200,
          transition: false,
        });
        destroy = () => {
          for (const card of cards) {
            (card as HTMLElement & { vanillaTilt?: { destroy: () => void } }).vanillaTilt?.destroy();
          }
        };
      })();
    };
    let cancelIdle: () => void;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 200 });
      cancelIdle = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(start, 60);
      cancelIdle = () => window.clearTimeout(id);
    }
    return () => {
      cancelled = true;
      cancelIdle();
      destroy?.();
    };
  }, [pathname]);

  // View Transitions on plain same-origin link clicks.
  React.useEffect(() => {
    if (reducedMotion()) return;
    const doc = document as Document & {
      startViewTransition?: (update: () => void) => unknown;
    };
    if (typeof doc.startViewTransition !== "function") return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as HTMLElement).closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      doc.startViewTransition?.(() => {
        router.push(`${url.pathname}${url.search}${url.hash}`);
      });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [router]);

  return null;
}
