"use client";

/**
 * Lost & Found photo media: BlurHash blurred preview while the real
 * photo loads (existing photos without a hash fall back gracefully),
 * plus a subtle Color Thief tint — a soft glow/border derived from
 * the photo itself, cached per image, Cobalt fallback on any
 * failure (including CORS). No layout shift: same aspect-video box.
 */
import Image from "next/image";
import * as React from "react";
import { cn } from "@/lib/utils";

const tintCache = new Map<string, string>();

export function PhotoCardMedia({
  src,
  alt,
  blurhash,
  onEnlarge,
}: {
  src: string;
  alt: string;
  blurhash?: string | null;
  onEnlarge?: () => void;
}) {
  const [loaded, setLoaded] = React.useState(false);
  const [tint, setTint] = React.useState<string | null>(() => tintCache.get(src) ?? null);
  const [BlurhashCanvas, setBlurhashCanvas] = React.useState<React.ComponentType<{
    hash: string;
    width: number;
    height: number;
    punch?: number;
    style?: React.CSSProperties;
  }> | null>(null);

  React.useEffect(() => {
    if (!blurhash) return;
    let cancelled = false;
    void import("react-blurhash").then((mod) => {
      if (!cancelled) setBlurhashCanvas(() => mod.Blurhash as never);
    });
    return () => {
      cancelled = true;
    };
  }, [blurhash]);

  React.useEffect(() => {
    if (tintCache.has(src)) return;
    let cancelled = false;
    const idle = window.setTimeout(() => {
      void (async () => {
        try {
          const { getColorSync } = await import("colorthief");
          const image = new window.Image();
          image.crossOrigin = "anonymous";
          image.src = src;
          await image.decode();
          if (cancelled) return;
          const colour = getColorSync(image);
          if (!colour) return;
          const value = colour.hex();
          tintCache.set(src, value);
          if (!cancelled) setTint(value);
        } catch {
          // CORS/decode failure: keep the Cobalt border, no tint.
        }
      })();
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(idle);
    };
  }, [src]);

  return (
    <button
      type="button"
      onClick={onEnlarge}
      className="group relative block h-full w-full cursor-zoom-in outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
      aria-label={`Enlarge ${alt} — swipe through all listing photos`}
      style={
        tint
          ? {
              boxShadow: `inset 0 0 0 2px color-mix(in srgb, ${tint} 55%, transparent), inset 0 -28px 36px -18px color-mix(in srgb, ${tint} 45%, transparent)`,
            }
          : undefined
      }
    >
      {blurhash && BlurhashCanvas && !loaded ? (
        <BlurhashCanvas
          hash={blurhash}
          width={400}
          height={225}
          punch={1}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
        />
      ) : null}
      <Image
        src={src}
        alt={alt}
        width={800}
        height={600}
        unoptimized
        onLoad={() => setLoaded(true)}
        className={cn(
          "relative h-full w-full object-cover transition-opacity duration-300",
          blurhash && !loaded ? "opacity-0" : "opacity-100",
        )}
      />
    </button>
  );
}
