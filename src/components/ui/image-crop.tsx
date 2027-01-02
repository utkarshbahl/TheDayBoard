"use client";

/**
 * Central image cropper (react-easy-crop, lazy chunk): drag to
 * reposition, pinch/slider zoom, then export. One system enhancing
 * the existing upload flows — Profile photo (square) and Lost &
 * Found photo (16:9 card frame) — instead of hand-rolled canvas
 * dragging or silent centre-crop. Same Dialog shell as every popup:
 * background blurs, scroll locks.
 */
import dynamic from "next/dynamic";
import "react-easy-crop/react-easy-crop.css";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

interface CropperProps {
  image: string;
  crop: { x: number; y: number };
  zoom: number;
  aspect: number;
  cropShape: "rect" | "round";
  showGrid: boolean;
  onCropChange: (crop: { x: number; y: number }) => void;
  onZoomChange: (zoom: number) => void;
  onCropComplete: (percent: CropArea, pixels: CropArea) => void;
}
const Cropper = dynamic(() => import("react-easy-crop"), { ssr: false }) as React.ComponentType<CropperProps>;

export interface CroppedImage {
  blob: Blob;
  dataUrl: string;
  file: File;
}

interface CropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function ImageCropDialog({
  file,
  title,
  description,
  aspect,
  exportWidth,
  round = false,
  applyLabel = "Apply photo",
  onClose,
  onApply,
  onError,
}: {
  file: File | null;
  title: string;
  description: string;
  aspect: number;
  exportWidth: number;
  round?: boolean;
  applyLabel?: string;
  onClose: () => void;
  onApply: (image: CroppedImage) => void;
  onError: (message: string) => void;
}) {
  const [imageUrl, setImageUrl] = React.useState("");
  const [crop, setCrop] = React.useState({ x: 0, y: 0 });
  const [zoom, setZoom] = React.useState(1);
  const [area, setArea] = React.useState<CropArea | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setArea(null);
    if (!file) {
      setImageUrl("");
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function apply() {
    if (!file || !imageUrl || !area) return;
    setBusy(true);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = imageUrl;
      });
      const out = document.createElement("canvas");
      out.width = exportWidth;
      out.height = Math.round(exportWidth / aspect);
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("no canvas");
      ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, out.width, out.height);
      const webp = out.toDataURL("image/webp", 0.86);
      const dataUrl = webp.startsWith("data:image/webp") ? webp : out.toDataURL("image/jpeg", 0.86);
      const mimeType = dataUrl.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
      const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, mimeType, 0.86));
      if (!blob) throw new Error("no blob");
      const ext = mimeType === "image/webp" ? "webp" : "jpg";
      onApply({
        blob,
        dataUrl,
        file: new File([blob], `photo.${ext}`, { type: mimeType }),
      });
    } catch {
      onError("That image file could not be opened.");
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={file !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="glass max-w-[var(--dimension-modal-sm)]">
        <DialogHeader>
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-label-lg)] text-cobalt-muted">
            FRAME PHOTO
          </p>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="relative mx-auto aspect-square w-full max-w-[var(--dimension-panel-md)] overflow-hidden rounded-[var(--radius-inner)] border border-border bg-cobalt-inner shadow-depth-inner">
          {imageUrl ? (
            <Cropper
              image={imageUrl}
              crop={crop}
              zoom={zoom}
              aspect={aspect}
              cropShape={round ? "round" : "rect"}
              showGrid={!round}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={(_percent, pixels) => setArea(pixels)}
            />
          ) : null}
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="image-crop-zoom">Zoom</Label>
          <Slider
            id="image-crop-zoom"
            min={1}
            max={3}
            step={0.02}
            value={[zoom]}
            onValueChange={([value]) => setZoom(value || 1)}
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} className="flex-1">
            Cancel
          </Button>
          <Button type="button" onClick={() => void apply()} disabled={!area || busy} className="flex-1">
            {busy ? "Preparing…" : applyLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
