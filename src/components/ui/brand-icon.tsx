"use client";

/**
 * Simple Icons brand logos — only the two icons actually used are
 * imported (tree-shaken; no icon pack in the bundle), rendered in
 * each brand's official colour, never recoloured to the palette.
 * The Google logo is untouched (its own component).
 */
import { siCodeforces, siYoutube } from "simple-icons";

const ICONS = {
  codeforces: siCodeforces,
  youtube: siYoutube,
} as const;

export function BrandIcon({
  brand,
  className = "size-4",
}: {
  brand: keyof typeof ICONS;
  className?: string;
}) {
  const icon = ICONS[brand];
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={`${className} shrink-0`} fill={`#${icon.hex}`}>
      <path d={icon.path} />
    </svg>
  );
}
