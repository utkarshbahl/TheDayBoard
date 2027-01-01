"use client";

/**
 * Three.js hero backdrop: a slow-rotating cobalt point sphere behind
 * the home greeting. Three is dynamic-imported after idle, so it adds
 * nothing to first load. Pauses when off-screen or the tab is hidden,
 * capped pixel ratio, no animation for reduced-motion users, and the
 * canvas never intercepts touches.
 */
import * as React from "react";

const POINT_COUNT = 420;
const RADIUS = 1.6;

export function ThreeHero() {
  const hostRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let cancelled = false;
    let cleanup: (() => void) | undefined;

    const start = () => {
      void (async () => {
        const THREE = await import("three");
        if (cancelled || !hostRef.current) return;

        const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 20);
        camera.position.z = 4.2;

        const positions = new Float32Array(POINT_COUNT * 3);
        for (let i = 0; i < POINT_COUNT; i += 1) {
          // Even sphere distribution (Fibonacci), no random clumps.
          const y = 1 - (i / (POINT_COUNT - 1)) * 2;
          const ring = Math.sqrt(Math.max(0, 1 - y * y));
          const theta = i * 2.399963;
          positions[i * 3] = Math.cos(theta) * ring * RADIUS;
          positions[i * 3 + 1] = y * RADIUS;
          positions[i * 3 + 2] = Math.sin(theta) * ring * RADIUS;
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        const colour =
          getComputedStyle(document.documentElement).getPropertyValue("--cobalt-badge").trim() || "#33467e";
        const material = new THREE.PointsMaterial({
          color: new THREE.Color(colour),
          size: 0.035,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
        });
        const points = new THREE.Points(geometry, material);
        scene.add(points);
        host.appendChild(renderer.domElement);

        const resize = () => {
          const { clientWidth: w, clientHeight: h } = host;
          if (!w || !h) return;
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        };
        resize();
        const resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(host);

        let visible = true;
        const intersection = new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
        });
        intersection.observe(host);

        let frame = 0;
        const tick = () => {
          frame = requestAnimationFrame(tick);
          if (!visible || document.hidden) return;
          points.rotation.y += 0.0016;
          points.rotation.x += 0.0004;
          renderer.render(scene, camera);
        };
        tick();

        cleanup = () => {
          cancelAnimationFrame(frame);
          resizeObserver.disconnect();
          intersection.disconnect();
          geometry.dispose();
          material.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      })();
    };

    let cancelIdle: () => void;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 2000 });
      cancelIdle = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(start, 400);
      cancelIdle = () => window.clearTimeout(id);
    }

    return () => {
      cancelled = true;
      cancelIdle();
      cleanup?.();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden opacity-70 [&>canvas]:block"
    />
  );
}
