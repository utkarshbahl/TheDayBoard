"use client";

/**
 * Three.js + WebGL shader hero backdrop: a slow-rotating cobalt
 * point sphere behind the home greeting, points sized/pulsed by a
 * custom shader and drifting with scroll/pointer parallax. This is
 * the visible WebGL enhancement in the existing hero system (Spline
 * would need his own scene asset/account, so no placeholder scene).
 * Three is dynamic-imported after idle, so it adds nothing to first
 * load. Pauses when off-screen or the tab is hidden, capped pixel
 * ratio, no animation for reduced-motion users, and the canvas
 * never intercepts touches.
 */
import * as React from "react";

const POINT_COUNT = 1400;
const RADIUS = 1.9;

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
        const rootStyle = getComputedStyle(document.documentElement);
        const badge = rootStyle.getPropertyValue("--cobalt-badge").trim() || "#33467e";
        const cta = rootStyle.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
        // WebGL shader points: size pulses with time + depth, colour
        // mixes badge -> CTA by height, soft round sprites.
        const material = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: {
            uTime: { value: 0 },
            uBadge: { value: new THREE.Color(badge) },
            uCta: { value: new THREE.Color(cta) },
          },
          vertexShader: `
            uniform float uTime;
            varying float vMix;
            void main() {
              vMix = clamp(position.y / 3.8 + 0.5, 0.0, 1.0);
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              float pulse = 1.0 + 0.35 * sin(uTime * 1.6 + position.x * 2.0 + position.y * 3.0);
              gl_PointSize = 34.0 * pulse / -mv.z;
              gl_Position = projectionMatrix * mv;
            }`,
          fragmentShader: `
            uniform vec3 uBadge;
            uniform vec3 uCta;
            varying float vMix;
            void main() {
              vec2 uv = gl_PointCoord - 0.5;
              float d = length(uv);
              // Bloom-style glow in the existing shader (soft halo +
              // bright core) — no second renderer/post chain needed.
              float halo = smoothstep(0.5, 0.0, d) * 0.35;
              float core = smoothstep(0.22, 0.05, d) * 0.85;
              float alpha = clamp(halo + core, 0.0, 1.0);
              if (alpha < 0.01) discard;
              vec3 colour = mix(uBadge, uCta, vMix) * (1.0 + core * 0.6);
              gl_FragColor = vec4(colour, alpha);
            }`,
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

        // Pointer parallax: sphere leans gently toward the cursor
        // (fine pointers only; touch scroll keeps native feel).
        let targetX = 0;
        let targetY = 0;
        const onPointer = (event: PointerEvent) => {
          targetY = (event.clientX / window.innerWidth - 0.5) * 0.5;
          targetX = (event.clientY / window.innerHeight - 0.5) * 0.3;
        };
        if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          window.addEventListener("pointermove", onPointer, { passive: true });
        }
        let frame = 0;
        const started = performance.now();
        const tick = () => {
          frame = requestAnimationFrame(tick);
          if (!visible || document.hidden) return;
          material.uniforms.uTime.value = (performance.now() - started) / 1000;
          points.rotation.y += 0.0035 + (targetY - (points.rotation.y % (Math.PI * 2))) * 0.0004;
          points.rotation.x += (targetX - points.rotation.x) * 0.03 + 0.0004;
          renderer.render(scene, camera);
        };
        tick();

        cleanup = () => {
          cancelAnimationFrame(frame);
          window.removeEventListener("pointermove", onPointer);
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
      const id = window.requestIdleCallback(start, { timeout: 800 });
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
      data-parallax="36"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden opacity-100 [&>canvas]:block"
    />
  );
}
