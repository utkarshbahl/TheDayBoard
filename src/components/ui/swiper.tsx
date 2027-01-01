"use client";

/**
 * Central Swiper carousel — the one place Swiper runs, so every
 * swipeable surface behaves the same. Lazy by design: this module is
 * dynamic-imported by its page, so Swiper + its CSS load only when a
 * carousel is actually opened, never on first paint.
 *
 * Controlled: `index` is the source of truth (day selector buttons,
 * tabs etc. stay in sync both ways). Until Swiper is ready only the
 * active slide renders, so there is no stacked-slides flash.
 * Reduced-motion users get instant slide changes.
 */
import "swiper/css";
import * as React from "react";

export const SWIPER = {
  speedMs: 320,
  thresholdPx: 8,
} as const;

export function SwipeCarousel({
  index,
  onIndexChange,
  ariaLabel,
  children,
}: {
  index: number;
  onIndexChange: (index: number) => void;
  ariaLabel: string;
  children: React.ReactNode[];
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const swiperRef = React.useRef<{
    slideTo: (i: number, speed?: number) => void;
    destroy: () => void;
  } | null>(null);
  const [ready, setReady] = React.useState(false);
  const indexRef = React.useRef(index);
  indexRef.current = index;
  const callbackRef = React.useRef(onIndexChange);
  callbackRef.current = onIndexChange;

  React.useEffect(() => {
    if (!ready || !rootRef.current) return;
    let cancelled = false;
    void (async () => {
      const [{ default: Swiper }, { A11y, Keyboard }] = await Promise.all([
        import("swiper"),
        import("swiper/modules"),
      ]);
      if (cancelled || !rootRef.current) return;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const swiper = new Swiper(rootRef.current, {
        modules: [A11y, Keyboard],
        initialSlide: indexRef.current,
        speed: reduced ? 0 : SWIPER.speedMs,
        threshold: SWIPER.thresholdPx,
        autoHeight: true,
        keyboard: { enabled: true, onlyInViewport: true },
        a11y: { enabled: true },
        on: {
          slideChange: (instance) => callbackRef.current(instance.activeIndex),
        },
      });
      swiperRef.current = swiper;
    })();
    return () => {
      cancelled = true;
      swiperRef.current?.destroy();
      swiperRef.current = null;
    };
  }, [ready]);

  // External control (selector buttons) drives the carousel.
  React.useEffect(() => {
    swiperRef.current?.slideTo(index);
  }, [index]);

  React.useEffect(() => {
    setReady(true);
  }, []);

  if (!ready) {
    return (
      <div role="region" aria-roledescription="carousel" aria-label={ariaLabel}>
        {children[index]}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="swiper w-full"
      role="region"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
    >
      <div className="swiper-wrapper">
        {children.map((child, slideIndex) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: slides are positional by design
          <div key={slideIndex} className="swiper-slide">
            {child}
          </div>
        ))}
      </div>
    </div>
  );
}
