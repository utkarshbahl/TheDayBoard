"use client";

/**
 * Jam ambient visual: the cobalt point-sphere orb (moved here from
 * the Home greeting, where it meant nothing). In a Jam room it
 * earns its place: it spins and pulses while the song plays,
 * settles when paused, and the bright dot orbiting it marks the
 * song's progress around the ring. Honest decoration synced to
 * playback state — YouTube audio is cross-origin and cannot be
 * analysed, so nothing here claims to react to the actual sound.
 * Three is dynamic-imported on open, pauses hidden/off-screen,
 * capped pixel ratio, reduced-motion gets a still orb (progress
 * dot still tracks), user can switch it off, Admin can disable
 * it sitewide.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useJamAmbientEnabled } from "@/lib/data/hooks";

const POINT_COUNT = 1400;
const RADIUS = 1.9;
const ORBIT_RADIUS = 2.45;

export function JamAmbientVisual({
  playing,
  progress,
}: {
  playing: boolean;
  /** 0..1 song progress. */
  progress: number;
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [on, setOn] = React.useState(true);
  const enabled = useJamAmbientEnabled();
  const stateRef = React.useRef({ playing, progress });
  stateRef.current = { playing, progress };

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host || !on || enabled.data === false) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    void (async () => {
      try {
        const THREE = await import("three");
        if (cancelled || !hostRef.current) return;

        const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 20);
        camera.position.z = 6.4;

        const positions = new Float32Array(POINT_COUNT * 3);
        for (let i = 0; i < POINT_COUNT; i += 1) {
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
        const material = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          uniforms: {
            uTime: { value: 0 },
            uPulse: { value: 0 },
            uBadge: { value: new THREE.Color(badge) },
            uCta: { value: new THREE.Color(cta) },
          },
          vertexShader: `
          uniform float uTime;
          uniform float uPulse;
          varying float vMix;
          void main() {
            vMix = clamp(position.y / 3.8 + 0.5, 0.0, 1.0);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            float pulse = 1.0 + uPulse * 0.35 * sin(uTime * 1.6 + position.x * 2.0 + position.y * 3.0);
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

        // Orbit ring + progress dot: one lap = the whole song.
        const ringPoints: InstanceType<typeof THREE.Vector3>[] = [];
        for (let i = 0; i <= 128; i += 1) {
          const angle = (i / 128) * Math.PI * 2;
          ringPoints.push(
            new THREE.Vector3(Math.cos(angle) * ORBIT_RADIUS, Math.sin(angle) * ORBIT_RADIUS * 0.42, 0),
          );
        }
        const ringGeometry = new THREE.BufferGeometry().setFromPoints(ringPoints);
        const ringMaterial = new THREE.LineBasicMaterial({
          color: new THREE.Color(badge),
          transparent: true,
          opacity: 0.55,
        });
        const ring = new THREE.Line(ringGeometry, ringMaterial);
        scene.add(ring);
        const dotGeometry = new THREE.SphereGeometry(0.11, 16, 16);
        const dotMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(cta) });
        const dot = new THREE.Mesh(dotGeometry, dotMaterial);
        scene.add(dot);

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
        let pulse = 0;
        const started = performance.now();
        const tick = () => {
          frame = requestAnimationFrame(tick);
          if (!visible || document.hidden) return;
          const { playing: isPlaying, progress: songProgress } = stateRef.current;
          material.uniforms.uTime.value = (performance.now() - started) / 1000;
          // Ease pulse/spin with play state: lively playing, settled paused.
          pulse += ((isPlaying && !reduced ? 1 : 0) - pulse) * 0.04;
          material.uniforms.uPulse.value = pulse;
          if (!reduced) points.rotation.y += 0.0012 + pulse * 0.005;
          const angle = Math.PI / 2 - Math.min(1, Math.max(0, songProgress)) * Math.PI * 2;
          dot.position.set(Math.cos(angle) * ORBIT_RADIUS, Math.sin(angle) * ORBIT_RADIUS * 0.42, 0.2);
          renderer.render(scene, camera);
        };
        tick();

        cleanup = () => {
          cancelAnimationFrame(frame);
          resizeObserver.disconnect();
          intersection.disconnect();
          geometry.dispose();
          material.dispose();
          ringGeometry.dispose();
          ringMaterial.dispose();
          dotGeometry.dispose();
          dotMaterial.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      } catch {
        /* widget load failure: page stays up */
      }
    })();

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [on, enabled.data]);

  if (enabled.data === false) return null;
  return (
    <div className="grid gap-1.5">
      <div className="relative overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner">
        {on ? <div ref={hostRef} aria-hidden className="h-36 w-full max700:h-32 [&>canvas]:block" /> : null}
        <span className="absolute top-2 left-3 text-[length:var(--type-caption)] font-extrabold tracking-widest text-cobalt-muted uppercase">
          Ambient visual
        </span>
        <Button
          type="button"
          variant="secondary"
          size="compact"
          aria-pressed={on}
          className="absolute top-2 right-2"
          onClick={() => setOn((value) => !value)}
        >
          {on ? "Visual off" : "Visual on"}
        </Button>
      </div>
      <p className="text-xs font-medium text-cobalt-muted">
        The orb spins while the song plays and the dot laps the ring with its progress — YouTube audio
        can&apos;t be analysed, so it doesn&apos;t pretend to hear the music.
      </p>
    </div>
  );
}
