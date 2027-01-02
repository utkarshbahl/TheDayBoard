"use client";

import Konva from "konva";
import * as React from "react";
import { Layer, Line, Stage } from "react-konva";
import { Button } from "@/components/ui/button";

interface Stroke {
  points: number[];
  colour: string;
}

const COLOURS = ["#b4c5ff", "#ffcc00", "#7ee2a8", "#ff8fa3"] as const;

export function DoodleStage() {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(640);
  const [strokes, setStrokes] = React.useState<Stroke[]>([]);
  const [colour, setColour] = React.useState<string>(COLOURS[0]);
  const drawingRef = React.useRef(false);

  React.useEffect(() => {
    Konva.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(() => setWidth(host.clientWidth || 640));
    observer.observe(host);
    setWidth(host.clientWidth || 640);
    return () => observer.disconnect();
  }, []);

  const point = (event: {
    target: { getStage(): { getPointerPosition(): { x: number; y: number } | null } | null };
  }) => {
    const stage = event.target.getStage();
    return stage?.getPointerPosition() ?? null;
  };

  return (
    <div className="grid gap-2">
      <div
        ref={hostRef}
        className="overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner"
      >
        <Stage
          width={width}
          height={300}
          onMouseDown={(event) => {
            const pos = point(event as never);
            if (!pos) return;
            drawingRef.current = true;
            setStrokes((prev) => [...prev, { points: [pos.x, pos.y], colour }]);
          }}
          onMouseMove={(event) => {
            if (!drawingRef.current) return;
            const pos = point(event as never);
            if (!pos) return;
            setStrokes((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last) next[next.length - 1] = { ...last, points: [...last.points, pos.x, pos.y] };
              return next;
            });
          }}
          onMouseUp={() => {
            drawingRef.current = false;
          }}
          onTouchStart={(event) => {
            const pos = point(event as never);
            if (!pos) return;
            drawingRef.current = true;
            setStrokes((prev) => [...prev, { points: [pos.x, pos.y], colour }]);
          }}
          onTouchMove={(event) => {
            if (!drawingRef.current) return;
            const pos = point(event as never);
            if (!pos) return;
            setStrokes((prev) => {
              const next = [...prev];
              const last = next[next.length - 1];
              if (last) next[next.length - 1] = { ...last, points: [...last.points, pos.x, pos.y] };
              return next;
            });
          }}
          onTouchEnd={() => {
            drawingRef.current = false;
          }}
        >
          <Layer>
            {strokes.map((stroke, index) => (
              <Line
                // biome-ignore lint/suspicious/noArrayIndexKey: strokes are positional
                key={index}
                points={stroke.points}
                stroke={stroke.colour}
                strokeWidth={4}
                tension={0.45}
                lineCap="round"
                lineJoin="round"
              />
            ))}
          </Layer>
        </Stage>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {COLOURS.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={`Doodle colour ${value}`}
            aria-pressed={colour === value}
            onClick={() => setColour(value)}
            className="size-11 rounded-full border-2 border-border outline-none focus-visible:outline-2 focus-visible:outline-cobalt-cta"
            style={{
              background: value,
              outline: colour === value ? "2px solid var(--cobalt-cta)" : undefined,
            }}
          />
        ))}
        <Button
          type="button"
          variant="secondary"
          size="compact"
          onClick={() => setStrokes((prev) => prev.slice(0, -1))}
        >
          Undo stroke
        </Button>
        <Button type="button" variant="secondary" size="compact" onClick={() => setStrokes([])}>
          Clear
        </Button>
      </div>
    </div>
  );
}
