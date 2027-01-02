"use client";

/**
 * React Resizable Panels drag divider for Compare surfaces
 * (Academics curricula, Placements companies): drag or arrow-key the
 * handle to give either side more room; split persists per device.
 * Lazy chunk — loads only when a compare opens. Mobile keeps both
 * sides usable with a minimum size each.
 */
import * as React from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

export function ResizableCompare({
  left,
  right,
  label,
}: {
  left: React.ReactNode;
  right: React.ReactNode;
  label: string;
}) {
  const [split, setSplit] = React.useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEYS.compareSplit));
      return saved >= 30 && saved <= 70 ? saved : 50;
    } catch {
      return 50;
    }
  });
  return (
    <div>
      <Group
        orientation="horizontal"
        className="w-full"
        onLayoutChanged={(layout: Record<string, number>) => {
          const next = layout.left;
          if (typeof next === "number" && next >= 25 && next <= 75) {
            setSplit(next);
            try {
              localStorage.setItem(STORAGE_KEYS.compareSplit, String(Math.round(next)));
            } catch {
              // Best-effort.
            }
          }
        }}
      >
        <Panel id="left" defaultSize={split} minSize={28}>
          <div className="h-full pr-1">{left}</div>
        </Panel>
        <Separator
          aria-label={`${label} divider — drag or use arrow keys`}
          className="mx-1 w-2.5 shrink-0 cursor-col-resize rounded-full bg-cobalt-inner shadow-depth-inner outline-none transition-colors hover:bg-cobalt-cta/40 focus-visible:bg-cobalt-cta/60 data-[separator=active]:bg-cobalt-cta/60"
        />
        <Panel id="right" defaultSize={100 - split} minSize={28}>
          <div className="h-full pl-1">{right}</div>
        </Panel>
      </Group>
      <p className="mt-1.5 text-xs font-medium text-cobalt-muted">
        Drag the divider (or focus it and use arrow keys) to resize each side.
      </p>
    </div>
  );
}
