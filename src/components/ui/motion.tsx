"use client";

/**
 * Central Motion system (motion library, LazyMotion + domAnimation so
 * only the small feature bundle loads). Every sitewide animation goes
 * through here — page transitions, section reveals, stagger — with one
 * set of timings matching the --motion-* CSS tokens. Reduced motion is
 * respected globally via MotionConfig; transform/opacity only, so it
 * stays cheap on phones and never repaints glass blur.
 */
import { domAnimation, LazyMotion, MotionConfig, m } from "motion/react";
import { usePathname } from "next/navigation";
import type * as React from "react";

/** Seconds, mirroring --motion-fast/base/progress in globals.css. */
export const MOTION = {
  fast: 0.15,
  base: 0.2,
  page: 0.32,
  ease: [0.22, 1, 0.36, 1] as const,
  risePx: 10,
  stagger: 0.05,
} as const;

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user" transition={{ duration: MOTION.base, ease: [...MOTION.ease] }}>
        {children}
      </MotionConfig>
    </LazyMotion>
  );
}

/**
 * Page transition: content fades and rises a touch on every route
 * change. Keyed by pathname; first paint animates the same way, so
 * there is no flash of unstyled/old content.
 */
export function PageTransition({ children, className }: { children: React.ReactNode; className?: string }) {
  const pathname = usePathname();
  return (
    <m.div
      key={pathname}
      className={className}
      initial={{ opacity: 0, y: MOTION.risePx }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: MOTION.page, ease: [...MOTION.ease] }}
    >
      {children}
    </m.div>
  );
}

/** Reveal a section once when it scrolls into view. */
export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: MOTION.risePx }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: MOTION.page, ease: [...MOTION.ease], delay }}
    >
      {children}
    </m.div>
  );
}
