"use client";

/**
 * SimpleBar central wrapper: cleaner thin scrollbar for inner
 * scroll areas (Jam chat/queue, Admin panels) on desktop. Mobile
 * keeps native scroll untouched, page scroll/Lenis/sticky chrome
 * are never involved, and SimpleBar is dynamic-imported only when
 * a wrapped area first renders on a fine-pointer device.
 */
import * as React from "react";

export function SimpleScroll({
  className,
  children,
  ariaLabel,
}: {
  className?: string;
  children: React.ReactNode;
  ariaLabel?: string;
}) {
  const [Bar, setBar] = React.useState<React.ComponentType<{
    className?: string;
    children?: React.ReactNode;
  }> | null>(null);

  React.useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ default: SimpleBar }] = await Promise.all([
          import("simplebar-react"),
          import("simplebar-react/dist/simplebar.min.css"),
          import("./simple-scroll.css"),
        ]);
        if (!cancelled) setBar(() => SimpleBar as never);
      } catch {
        /* widget load failure: page stays up */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!Bar) {
    return (
      <section className={className} aria-label={ariaLabel}>
        {children}
      </section>
    );
  }
  return (
    <Bar className={className}>
      <section aria-label={ariaLabel}>{children}</section>
    </Bar>
  );
}
