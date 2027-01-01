"use client";

// Profile photo cropper (legacy avatarCropModal in profile.html /
// profile.js): drag to reposition, zoom 1–3, square 240px stage,
// exported at 256px as WebP (JPEG fallback). Rendered in the shared
// Dialog, so the background blurs and scroll locks like every popup.
import { useCallback, useEffect, useRef, useState } from "react";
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
import { PROFILE_LIMITS } from "@/lib/data/profile";

const STAGE = PROFILE_LIMITS.cropStagePx;
const EXPORT = PROFILE_LIMITS.exportAvatarPx;

export interface CroppedAvatar {
  blob: Blob;
  dataUrl: string;
}

interface AvatarEditorProps {
  file: File | null;
  onClose: () => void;
  onApply: (avatar: CroppedAvatar) => void;
  onError: (message: string) => void;
}

export function AvatarEditor({ file, onClose, onApply, onError }: AvatarEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const clamp = useCallback((next: { x: number; y: number }, atZoom: number) => {
    const img = imageRef.current;
    if (!img) return next;
    const baseScale = Math.max(STAGE / img.width, STAGE / img.height);
    const maxX = Math.max(0, (img.width * baseScale * atZoom - STAGE) / 2);
    const maxY = Math.max(0, (img.height * baseScale * atZoom - STAGE) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }, []);

  useEffect(() => {
    setReady(false);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    imageRef.current = null;
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      setReady(true);
    };
    img.onerror = () => {
      onError("That image file could not be opened.");
      onClose();
    };
    img.src = objectUrl;
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, onClose, onError]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || !ready) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const clamped = clamp(offset, zoom);
    const baseScale = Math.max(STAGE / img.width, STAGE / img.height);
    const drawWidth = img.width * baseScale * zoom;
    const drawHeight = img.height * baseScale * zoom;
    ctx.clearRect(0, 0, STAGE, STAGE);
    ctx.fillStyle =
      getComputedStyle(document.documentElement).getPropertyValue("--cobalt-inner").trim() || "transparent";
    ctx.fillRect(0, 0, STAGE, STAGE);
    ctx.drawImage(
      img,
      (STAGE - drawWidth) / 2 + clamped.x,
      (STAGE - drawHeight) / 2 + clamped.y,
      drawWidth,
      drawHeight,
    );
  }, [ready, zoom, offset, clamp]);

  async function apply() {
    const img = imageRef.current;
    if (!img) return;
    const out = document.createElement("canvas");
    out.width = EXPORT;
    out.height = EXPORT;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    const clamped = clamp(offset, zoom);
    const ratio = EXPORT / STAGE;
    const baseScale = Math.max(EXPORT / img.width, EXPORT / img.height);
    const drawWidth = img.width * baseScale * zoom;
    const drawHeight = img.height * baseScale * zoom;
    ctx.drawImage(
      img,
      (EXPORT - drawWidth) / 2 + clamped.x * ratio,
      (EXPORT - drawHeight) / 2 + clamped.y * ratio,
      drawWidth,
      drawHeight,
    );
    const webpDataUrl = out.toDataURL("image/webp", 0.86);
    const dataUrl = webpDataUrl.startsWith("data:image/webp")
      ? webpDataUrl
      : out.toDataURL("image/jpeg", 0.86);
    const mimeType = dataUrl.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, mimeType, 0.86));
    if (!blob) {
      onError("That image file could not be opened.");
      return;
    }
    onApply({ blob, dataUrl });
  }

  return (
    <Dialog open={file !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="glass max-w-[var(--dimension-modal-sm)]">
        <DialogHeader>
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-label-lg)] text-cobalt-muted">
            FRAME PHOTO
          </p>
          <DialogTitle>Adjust your profile photo</DialogTitle>
          <DialogDescription>Drag the image to reposition, then adjust zoom.</DialogDescription>
        </DialogHeader>

        <div className="relative mx-auto size-[var(--dimension-panel-md)] max-w-full overflow-hidden rounded-[var(--radius-inner)] border border-border bg-cobalt-inner shadow-depth-inner">
          <canvas
            ref={canvasRef}
            width={STAGE}
            height={STAGE}
            className="size-full cursor-grab touch-none active:cursor-grabbing"
            aria-label="Photo crop area. Drag to reposition."
            onPointerDown={(event) => {
              dragRef.current = { x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!dragRef.current) return;
              // Displayed stage can shrink below STAGE on phones:
              // scale pointer travel into canvas coordinates.
              const rect = event.currentTarget.getBoundingClientRect();
              const scale = rect.width ? STAGE / rect.width : 1;
              const dx = (event.clientX - dragRef.current.x) * scale;
              const dy = (event.clientY - dragRef.current.y) * scale;
              dragRef.current = { x: event.clientX, y: event.clientY };
              setOffset((prev) => clamp({ x: prev.x + dx, y: prev.y + dy }, zoom));
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border-2 border-cobalt-cta/60"
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="profile-crop-zoom">Zoom</Label>
          <input
            id="profile-crop-zoom"
            type="range"
            min={1}
            max={3}
            step={0.02}
            value={zoom}
            onChange={(event) => {
              const nextZoom = Number(event.target.value) || 1;
              setZoom(nextZoom);
              setOffset((prev) => clamp(prev, nextZoom));
            }}
            className="w-full accent-[var(--cobalt-cta)]"
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} className="flex-1">
            Cancel
          </Button>
          <Button type="button" onClick={() => void apply()} disabled={!ready} className="flex-1">
            Apply photo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
