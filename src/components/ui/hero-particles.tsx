"use client";

/**
 * tsParticles ambient layer in the Home greeting hero (enhances the
 * existing Three shader hero — particles drift in front, shader
 * sphere behind; Games celebrations keep canvas-confetti, so the
 * two never fight on one event). Slim bundle, dynamic-imported
 * after idle, pauses off-screen/hidden, reduced-motion off,
 * Admin toggle home_particles_enabled.
 */
import * as React from "react";
import { useHomeParticlesEnabled } from "@/lib/data/hooks";

export function HeroParticles() {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const enabled = useHomeParticlesEnabled();

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host || enabled.data === false) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;

    const start = () => {
      void (async () => {
        const [{ tsParticles }, { loadSlim }] = await Promise.all([
          import("@tsparticles/engine"),
          import("@tsparticles/slim"),
        ]);
        if (cancelled || !hostRef.current) return;
        await loadSlim(tsParticles);
        const styles = getComputedStyle(document.documentElement);
        const cta = styles.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
        const badge = styles.getPropertyValue("--cobalt-badge").trim() || "#33467e";
        const container = await tsParticles.load({
          id: "dayboard-hero-particles",
          element: host,
          options: {
            fullScreen: { enable: false },
            fpsLimit: 45,
            detectRetina: false,
            pauseOnBlur: true,
            pauseOnOutsideViewport: true,
            particles: {
              number: { value: 42, density: { enable: true, width: 900, height: 500 } },
              color: { value: [cta, badge] },
              opacity: { value: { min: 0.15, max: 0.55 } },
              size: { value: { min: 1, max: 2.6 } },
              move: { enable: true, speed: 0.55, direction: "top", outModes: { default: "out" } },
              links: { enable: true, distance: 130, color: cta, opacity: 0.14, width: 1 },
            },
            interactivity: {
              events: { onHover: { enable: true, mode: "grab" } },
              modes: { grab: { distance: 150, links: { opacity: 0.35 } } },
            },
          },
        });
        if (cancelled) {
          container?.destroy();
          return;
        }
        destroy = () => container?.destroy();
      })();
    };

    let cancelIdle: () => void;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 900 });
      cancelIdle = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(start, 500);
      cancelIdle = () => window.clearTimeout(id);
    }
    return () => {
      cancelled = true;
      cancelIdle();
      destroy?.();
    };
  }, [enabled.data]);

  if (enabled.data === false) return null;
  return (
    <div
      ref={hostRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden [&>canvas]:block"
    />
  );
}
