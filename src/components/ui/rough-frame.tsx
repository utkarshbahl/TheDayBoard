"use client";

/**
 * Rough.js hand-drawn frame around an existing surface (matching
 * the Rough Notation underlines). The SVG lives INSIDE a relatively
 * positioned wrapper and is redrawn on resize — never a detached
 * absolute overlay (the underline glitch class). Lazy-loaded,
 * Cobalt token colour, static (reduced-motion safe by design).
 */
import * as React from "react";

export function RoughFrame({ children, label }: { children: React.ReactNode; label: string }) {
  const hostRef = React.useRef<HTMLElement>(null);
  const svgRef = React.useRef<SVGSVGElement>(null);

  React.useEffect(() => {
    const host = hostRef.current;
    const svg = svgRef.current;
    if (!host || !svg) return;
    let cancelled = false;
    let draw = () => {};
    void (async () => {
      const { default: rough } = await import("roughjs");
      if (cancelled) return;
      draw = () => {
        const { clientWidth: width, clientHeight: height } = host;
        if (!width || !height) return;
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.innerHTML = "";
        const colour =
          getComputedStyle(document.documentElement).getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
        const rc = rough.svg(svg);
        svg.append(
          rc.rectangle(6, 6, width - 12, height - 12, {
            stroke: colour,
            strokeWidth: 1.6,
            roughness: 1.4,
            bowing: 1.2,
            seed: 42,
          }),
        );
      };
      draw();
    })();
    const observer = new ResizeObserver(() => draw());
    observer.observe(host);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  return (
    <section ref={hostRef} className="relative" aria-label={label}>
      <svg
        ref={svgRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
        preserveAspectRatio="none"
      />
      <div className="relative p-4">{children}</div>
    </section>
  );
}
