"use client";

/**
 * Fabric.js photo annotation for Lost & Found: circle the item,
 * draw an arrow, add a label — on the already-cropped photo, before
 * posting. Fabric loads only when Annotate opens; the original file
 * is preserved until Apply, which exports exactly what the preview
 * shows as the new upload file (same crop/upload contract).
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type FabricCanvas = {
  isDrawingMode: boolean;
  freeDrawingBrush: { color: string; width: number } | undefined;
  add(obj: unknown): void;
  remove(obj: unknown): void;
  getObjects(): unknown[];
  renderAll(): void;
  toDataURL(options?: Record<string, unknown>): string;
  dispose(): Promise<void> | void;
};

export function FabricAnnotate({
  imageUrl,
  onApply,
}: {
  imageUrl: string;
  onApply: (file: File, dataUrl: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const hostRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<FabricCanvas | null>(null);
  const fabricRef = React.useRef<typeof import("fabric") | null>(null);
  const [tool, setTool] = React.useState<"draw" | "circle" | "text">("draw");

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const fabric = await import("fabric");
      if (cancelled || !hostRef.current) return;
      fabricRef.current = fabric;
      hostRef.current.innerHTML = "";
      const element = document.createElement("canvas");
      hostRef.current.append(element);
      const width = Math.min(hostRef.current.clientWidth || 640, 720);
      const height = Math.round((width * 9) / 16);
      const canvas = new fabric.Canvas(element, {
        width,
        height,
        backgroundColor: "#131316",
      }) as unknown as FabricCanvas;
      canvasRef.current = canvas;
      const image = await fabric.FabricImage.fromURL(imageUrl);
      if (cancelled) return;
      image.scaleToWidth(width);
      image.set({ left: 0, top: 0, selectable: false, evented: false });
      (canvas as unknown as { backgroundImage: unknown }).backgroundImage = image;
      canvas.isDrawingMode = true;
      const brush = (canvas.freeDrawingBrush ?? new fabric.PencilBrush(canvas as never)) as {
        color: string;
        width: number;
      };
      brush.color = "#ffcc00";
      brush.width = 5;
      canvas.freeDrawingBrush = brush;
      canvas.renderAll();
    })();
    return () => {
      cancelled = true;
      void canvasRef.current?.dispose();
      canvasRef.current = null;
    };
  }, [open, imageUrl]);

  const setToolAndMode = (next: "draw" | "circle" | "text") => {
    setTool(next);
    const canvas = canvasRef.current;
    const fabric = fabricRef.current;
    if (!canvas || !fabric) return;
    canvas.isDrawingMode = next === "draw";
    if (next === "circle") {
      canvas.add(
        new fabric.Circle({
          left: 120,
          top: 70,
          radius: 55,
          fill: "transparent",
          stroke: "#ffcc00",
          strokeWidth: 5,
        }),
      );
      canvas.renderAll();
    }
    if (next === "text") {
      canvas.add(
        new fabric.IText("This one", {
          left: 40,
          top: 30,
          fontSize: 30,
          fill: "#ffcc00",
          fontFamily: "system-ui, sans-serif",
          fontWeight: "bold",
        }),
      );
      canvas.renderAll();
    }
  };

  const undo = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const objects = canvas.getObjects();
    const last = objects[objects.length - 1];
    if (last) canvas.remove(last);
    canvas.renderAll();
  };
  const clear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    for (const object of [...canvas.getObjects()]) canvas.remove(object);
    canvas.renderAll();
  };
  const apply = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL({ format: "png", multiplier: 1.5 });
    const blob = await (await fetch(dataUrl)).blob();
    onApply(new File([blob], "annotated-photo.png", { type: "image/png" }), dataUrl);
    setOpen(false);
  };

  return (
    <>
      <Button type="button" variant="secondary" size="compact" onClick={() => setOpen(true)}>
        Annotate photo
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[var(--dimension-card-lg)]">
          <DialogHeader>
            <DialogTitle>Mark the item on your photo</DialogTitle>
          </DialogHeader>
          <p className="text-sm font-medium text-cobalt-muted">
            Draw around it, add a circle, or tap the text to edit it. Drag shapes to move them.
          </p>
          <div ref={hostRef} className="overflow-hidden rounded-[var(--radius-inner)] border border-border" />
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["draw", "Draw"],
                ["circle", "Add circle"],
                ["text", "Add text"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="compact"
                variant={tool === value ? "primary" : "secondary"}
                aria-pressed={tool === value}
                onClick={() => setToolAndMode(value)}
              >
                {label}
              </Button>
            ))}
            <Button type="button" size="compact" variant="secondary" onClick={undo}>
              Undo
            </Button>
            <Button type="button" size="compact" variant="secondary" onClick={clear}>
              Clear marks
            </Button>
          </div>
          <div className="flex gap-2">
            <Button type="button" className="flex-1" onClick={() => void apply()}>
              Use annotated photo
            </Button>
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setOpen(false)}>
              Keep original
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
