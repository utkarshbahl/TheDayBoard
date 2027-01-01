"use client";

// Central frosted glass: @creativoma/liquid-glass owns the backdrop
// effect for every glass surface (no hand-rolled glass CSS in
// components). Exact live look is preserved: displacement/refraction
// stay off (live is frosted, not liquid-distorted), tint is
// transparent because the central --glass-fill token already carries
// the Cobalt fill, and backdrop blur follows the Admin blur/glass
// customisation dataset exactly like the --glass-blur token cascade.
import { LiquidGlass } from "@creativoma/liquid-glass";
import * as React from "react";

/** Blur px per Admin customisation value (mirrors --glass-blur). */
const BLUR_PX = {
  balanced: 16,
  clear: 24,
  solid: 10,
  light: 8,
  heavy: 32,
  dome: 26,
  frost: 10,
  crystal: 6,
  prism: 7,
} as const;

function blurFromDataset(): number {
  if (typeof document === "undefined") return BLUR_PX.balanced;
  const data = document.documentElement.dataset;
  // Same precedence as globals.css: glassstyle beats blur beats glass.
  const style = data.glassstyle as keyof typeof BLUR_PX | undefined;
  if (style && style in BLUR_PX && style !== "balanced") return BLUR_PX[style];
  const blur = data.blur as keyof typeof BLUR_PX | undefined;
  if (blur && blur in BLUR_PX) return BLUR_PX[blur];
  const glass = data.glass as keyof typeof BLUR_PX | undefined;
  if (glass && glass in BLUR_PX) return BLUR_PX[glass];
  return BLUR_PX.balanced;
}

const VARIANT_FILL = {
  card: "bg-[var(--glass-fill)]",
  nav: "bg-[var(--nav-glass-fill)]",
  rail: "bg-[var(--rail-glass-fill)]",
  popup: "bg-[var(--glass-fill)]",
} as const;

export type FrostGlassVariant = keyof typeof VARIANT_FILL;

export const FrostGlass = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & {
    contentClassName?: string;
    as?: React.ElementType;
    variant?: FrostGlassVariant;
  }
>(({ className, contentClassName = "contents", as = "div", variant = "card", children, ...props }, ref) => {
  const [backdropBlur, setBackdropBlur] = React.useState<number>(BLUR_PX.balanced);
  React.useEffect(() => {
    setBackdropBlur(blurFromDataset());
    const observer = new MutationObserver(() => setBackdropBlur(blurFromDataset()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-glass", "data-blur", "data-glassstyle"],
    });
    return () => observer.disconnect();
  }, []);

  return (
    <LiquidGlass
      ref={ref}
      as={as}
      className={[VARIANT_FILL[variant], className].filter(Boolean).join(" ")}
      contentClassName={contentClassName}
      backdropBlur={backdropBlur}
      tintColor="transparent"
      displacementScale={0}
      refraction={0}
      {...props}
    >
      {children}
    </LiquidGlass>
  );
});
FrostGlass.displayName = "FrostGlass";
