"use client";

/**
 * PixiJS Snake board renderer — Pixi's distinct job (fast 2D
 * rendering with glow food + rounded segments), replacing the
 * hand-rolled canvas drawing. Game logic/scores are untouched.
 * Lazy chunk inside Games only, capped pixel ratio, renderer
 * destroyed on unmount, pauses when hidden.
 */
import * as React from "react";

export function PixiSnakeBoard({
  body,
  food,
  cells,
  swipeProps,
  className,
}: {
  body: readonly (readonly [number, number])[];
  food: readonly [number, number];
  cells: number;
  swipeProps: Record<string, unknown>;
  className?: string;
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const drawRef = React.useRef<(() => void) | null>(null);
  const stateRef = React.useRef({ body, food });
  stateRef.current = { body, food };

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void (async () => {
      const PIXI = await import("pixi.js");
      if (cancelled || !hostRef.current) return;
      const size = 600;
      const app = new PIXI.Application();
      await app.init({
        width: size,
        height: size,
        backgroundAlpha: 0,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      });
      if (cancelled) {
        app.destroy(true);
        return;
      }
      host.append(app.canvas);
      app.canvas.style.width = "100%";
      app.canvas.style.height = "100%";
      app.canvas.style.display = "block";
      const graphics = new PIXI.Graphics();
      app.stage.addChild(graphics);

      const colour = (name: string, fallback: string) => {
        const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return value || fallback;
      };
      const draw = () => {
        const { body: currentBody, food: currentFood } = stateRef.current;
        const cell = size / cells;
        graphics.clear();
        graphics.setStrokeStyle({ width: 1, color: colour("--hairline", "#3a3a42"), alpha: 0.7 });
        for (let i = 1; i < cells; i += 1) {
          graphics
            .moveTo(i * cell, 0)
            .lineTo(i * cell, size)
            .stroke();
          graphics
            .moveTo(0, i * cell)
            .lineTo(size, i * cell)
            .stroke();
        }
        if (currentFood[0] >= 0) {
          const cx = (currentFood[0] + 0.5) * cell;
          const cy = (currentFood[1] + 0.5) * cell;
          graphics
            .circle(cx, cy, cell * 0.48)
            .fill({ color: colour("--cobalt-error", "#ff6b6b"), alpha: 0.22 });
          graphics.circle(cx, cy, cell * 0.34).fill({ color: colour("--cobalt-error", "#ff6b6b") });
          graphics
            .circle(cx - cell * 0.1, cy - cell * 0.1, cell * 0.1)
            .fill({ color: "#ffffff", alpha: 0.75 });
        }
        currentBody.forEach(([x, y], index) => {
          graphics
            .roundRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4, cell * 0.32)
            .fill({ color: colour("--cobalt-cta", "#b4c5ff"), alpha: index === 0 ? 1 : 0.62 });
          if (index === 0) {
            graphics
              .circle((x + 0.38) * cell, (y + 0.4) * cell, cell * 0.07)
              .fill({ color: colour("--cobalt-cta-ink", "#10131f") });
            graphics
              .circle((x + 0.62) * cell, (y + 0.4) * cell, cell * 0.07)
              .fill({ color: colour("--cobalt-cta-ink", "#10131f") });
          }
        });
      };
      drawRef.current = draw;
      draw();
      const onVisibility = () => {
        if (document.hidden) app.ticker.stop();
        else app.ticker.start();
      };
      document.addEventListener("visibilitychange", onVisibility);
      const observer = new MutationObserver(draw);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
      cleanup = () => {
        document.removeEventListener("visibilitychange", onVisibility);
        observer.disconnect();
        drawRef.current = null;
        app.destroy(true, { children: true });
      };
    })();
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [cells]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: body/food are the redraw trigger; draw reads latest refs
  React.useEffect(() => {
    drawRef.current?.();
  }, [body, food]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label="Snake board"
      className={className}
      {...(swipeProps as React.HTMLAttributes<HTMLDivElement>)}
    />
  );
}
