"use client";

/**
 * Konva doodle pad on the Games hub — Konva's distinct job (scene
 * graph drawing), separate from Pixi snake rendering, Matter merge
 * physics and Fabric photo annotation. react-konva loads only when
 * the pad is opened; touch + mouse drawing, clear/undo, capped
 * pixel ratio, cleanup on unmount.
 */
import dynamic from "next/dynamic";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const DoodleStage = dynamic(() => import("./konva-doodle-stage").then((m) => m.DoodleStage), {
  ssr: false,
});

export function KonvaDoodle() {
  const [open, setOpen] = React.useState(false);
  return (
    <Card className="glass">
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight">🎨 Break doodle</h2>
            <p className="text-sm font-medium text-cobalt-muted">
              A quick sketch pad between games — draw with finger or mouse.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Close doodle pad" : "Open doodle pad"}
          </Button>
        </div>
        {open ? <DoodleStage /> : null}
      </CardContent>
    </Card>
  );
}
