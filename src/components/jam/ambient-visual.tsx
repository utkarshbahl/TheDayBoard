"use client";

/**
 * Jam ambient visual: flowing cobalt waves that move while the room
 * is playing and settle when paused, with a progress glow following
 * the song position. Honest decoration synced to playback state —
 * YouTube audio is cross-origin and cannot be analysed, so nothing
 * here claims to react to the actual sound. Canvas pauses when
 * hidden/off-screen; reduced-motion gets a still frame; the user
 * can switch it off, and Admin can disable it sitewide.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useJamAmbientEnabled } from "@/lib/data/hooks";

export function JamAmbientVisual({
  playing,
  progress,
}: {
  playing: boolean;
  /** 0..1 song progress. */
  progress: number;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [on, setOn] = React.useState(true);
  const enabled = useJamAmbientEnabled();
  const stateRef = React.useRef({ playing, progress });
  stateRef.current = { playing, progress };

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !on || enabled.data === false) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let visible = true;
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    });
    intersection.observe(canvas);
    const styles = getComputedStyle(document.documentElement);
    const cta = styles.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
    const badge = styles.getPropertyValue("--cobalt-badge").trim() || "#33467e";
    let phase = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      if (!visible || document.hidden) return;
      const { playing: isPlaying, progress: songProgress } = stateRef.current;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      if (canvas.width !== Math.round(width * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      if (isPlaying && !reduced) phase += 0.016;
      for (let wave = 0; wave < 3; wave += 1) {
        context.beginPath();
        const amplitude = height * (0.16 + wave * 0.07) * (isPlaying ? 1 : 0.35);
        for (let x = 0; x <= width; x += 6) {
          const y =
            height / 2 +
            Math.sin(x / (90 + wave * 40) + phase * (1.4 + wave * 0.5)) * amplitude +
            Math.sin(x / 37 + phase * 2.2) * amplitude * 0.25;
          if (x === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = wave === 1 ? badge : cta;
        context.globalAlpha = 0.75 - wave * 0.2;
        context.lineWidth = 2.4 - wave * 0.5;
        context.stroke();
      }
      context.globalAlpha = 1;
      // Progress glow dot travelling with the song.
      const dotX = Math.min(1, Math.max(0, songProgress)) * width;
      context.beginPath();
      context.arc(dotX, height / 2, 5, 0, Math.PI * 2);
      context.fillStyle = cta;
      context.fill();
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      intersection.disconnect();
    };
  }, [on, enabled.data]);

  if (enabled.data === false) return null;
  return (
    <div className="grid gap-1.5">
      <div className="relative overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner">
        {on ? <canvas ref={canvasRef} aria-hidden className="block h-24 w-full max700:h-20" /> : null}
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
        Decoration that follows play/pause and song progress — YouTube audio can&apos;t be analysed, so it
        doesn&apos;t pretend to hear the music.
      </p>
    </div>
  );
}
