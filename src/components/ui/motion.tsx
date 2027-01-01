"use client";

/**
 * Central Motion system (motion library, LazyMotion + domAnimation so
 * only the small feature bundle loads). Every sitewide animation goes
 * through here — page transitions, section reveals, stagger — with one
 * set of timings matching the --motion-* CSS tokens. Reduced motion is
 * respected globally via MotionConfig; transform/opacity only, so it
 * stays cheap on phones and never repaints glass blur.
 */
import {
  animate,
  domAnimation,
  LazyMotion,
  MotionConfig,
  m,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { usePathname } from "next/navigation";
import * as React from "react";

/** Seconds, mirroring --motion-fast/base/progress in globals.css. */
export const MOTION = {
  fast: 0.15,
  base: 0.2,
  page: 0.45,
  ease: [0.22, 1, 0.36, 1] as const,
  risePx: 24,
  stagger: 0.07,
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
      initial={{ opacity: 0, y: MOTION.risePx, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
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
      initial={{ opacity: 0, y: MOTION.risePx, scale: 0.98 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: MOTION.page, ease: [...MOTION.ease], delay }}
    >
      {children}
    </m.div>
  );
}

/**
 * Animated number: counts/springs to the new value whenever it
 * changes (stats, token, counts). Tabular by caller class; screen
 * readers get the final value via aria-label, the ticking digits are
 * aria-hidden. Reduced motion jumps straight to the value.
 */
export function AnimatedNumber({
  value,
  format = (n) => Math.round(n).toLocaleString("en-IN"),
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : 0);
  const [text, setText] = React.useState(() => format(reduce ? value : 0));
  const formatRef = React.useRef(format);
  formatRef.current = format;

  React.useEffect(() => {
    if (reduce) {
      mv.set(value);
      setText(formatRef.current(value));
      return;
    }
    const controls = animate(mv, value, {
      duration: 1,
      ease: [...MOTION.ease],
      onUpdate: (n) => setText(formatRef.current(n)),
    });
    return () => controls.stop();
  }, [value, reduce, mv]);

  return (
    <span className={className}>
      <span className="sr-only">{format(value)}</span>
      <span aria-hidden>{text}</span>
    </span>
  );
}

/**
 * One item in an animated list: fades/rises in once when scrolled
 * into view, staggered by position (capped so long lists never wait).
 * Transform/opacity only — cheap on phones, no glass repaint.
 */
export function ListItem({
  index = 0,
  children,
  className,
}: {
  index?: number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: MOTION.risePx, scale: 0.98 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, margin: "-24px" }}
      transition={{
        duration: MOTION.page,
        ease: [...MOTION.ease],
        delay: Math.min(index, 8) * MOTION.stagger,
      }}
    >
      {children}
    </m.div>
  );
}
