"use client";

/**
 * Matter.js physics strip under Merge 2048: every merge drops a
 * real physics ball labelled with the merged value — balls fall,
 * bounce and pile up with gravity/collisions. Engine pauses when
 * hidden/off-screen, cleans up on unmount, reduced-motion gets a
 * still pile. Matter loads only inside this game.
 */
import * as React from "react";

export function MergePhysics({ drops }: { drops: readonly number[] }) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const seenRef = React.useRef(0);
  const spawnRef = React.useRef<((value: number) => void) | null>(null);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void (async () => {
      const Matter = (await import("matter-js")).default;
      if (cancelled || !hostRef.current) return;
      const width = host.clientWidth || 560;
      const height = 150;
      const engine = Matter.Engine.create();
      const render = Matter.Render.create({
        element: host,
        engine,
        options: { width, height, wireframes: false, background: "transparent" },
      });
      const styles = getComputedStyle(document.documentElement);
      const cta = styles.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
      const walls = [
        Matter.Bodies.rectangle(width / 2, height + 12, width + 40, 24, { isStatic: true }),
        Matter.Bodies.rectangle(-12, height / 2, 24, height * 2, { isStatic: true }),
        Matter.Bodies.rectangle(width + 12, height / 2, 24, height * 2, { isStatic: true }),
      ];
      Matter.Composite.add(engine.world, walls);
      const labels = new Map<number, string>();
      spawnRef.current = (value: number) => {
        const radius = Math.min(30, 13 + Math.log2(Math.max(2, value)) * 2.2);
        const ball = Matter.Bodies.circle(40 + Math.random() * Math.max(40, width - 80), -radius, radius, {
          restitution: 0.55,
          friction: 0.25,
          render: { fillStyle: cta, strokeStyle: cta, lineWidth: 1 },
        });
        labels.set(ball.id, String(value));
        Matter.Composite.add(engine.world, ball);
        const bodies = Matter.Composite.allBodies(engine.world).filter((body) => !body.isStatic);
        if (bodies.length > 42) {
          Matter.Composite.remove(engine.world, bodies[0]);
          labels.delete(bodies[0].id);
        }
      };
      // Draw value labels over the balls each frame.
      Matter.Events.on(render, "afterRender", () => {
        const context = render.context;
        context.font = "800 12px system-ui, sans-serif";
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillStyle = styles.getPropertyValue("--cobalt-cta-ink").trim() || "#10131f";
        for (const body of Matter.Composite.allBodies(engine.world)) {
          const label = labels.get(body.id);
          if (label) context.fillText(label, body.position.x, body.position.y);
        }
      });
      const runner = Matter.Runner.create();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      Matter.Render.run(render);
      if (!reduced) Matter.Runner.run(runner, engine);
      let visible = true;
      const intersection = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        runner.enabled = visible && !document.hidden && !reduced;
      });
      intersection.observe(host);
      const onVisibility = () => {
        runner.enabled = visible && !document.hidden && !reduced;
      };
      document.addEventListener("visibilitychange", onVisibility);
      cleanup = () => {
        document.removeEventListener("visibilitychange", onVisibility);
        intersection.disconnect();
        Matter.Render.stop(render);
        Matter.Runner.stop(runner);
        Matter.Composite.clear(engine.world, false);
        Matter.Engine.clear(engine);
        render.canvas.remove();
        spawnRef.current = null;
      };
    })();
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  React.useEffect(() => {
    while (seenRef.current < drops.length) {
      spawnRef.current?.(drops[seenRef.current]);
      seenRef.current += 1;
    }
  }, [drops]);

  return (
    <div className="grid gap-1.5">
      <div
        ref={hostRef}
        aria-hidden
        className="overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner [&>canvas]:block [&>canvas]:w-full"
      />
      <p className="text-xs font-medium text-cobalt-muted">
        Merged tiles drop in here as physics balls — bigger merges, bigger balls.
      </p>
    </div>
  );
}
