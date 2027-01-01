"use client";

// Central frosted glass: @creativoma/liquid-glass owns the backdrop
// effect for the few surfaces that scroll over content (nav/rail).
// Cards/popups render as plain elements with the SAME central fill
// token: every card previously ran its own LiquidGlass backdrop blur
// + SVG displacement filter + tint layer (111 Card usages, dozens per
// page, doubled by the .glass backdrop-filter), which saturated the
// compositor — site very slow, buttons would not press, and stacked
// translucent fills made cards read as a dark bubble (2027-01-01).
// Behind a card is only the fixed dimmed wallpaper, so the 88/84%
// fill alone matches the nav colour; text stays sharp in front.
// Backdrop blur follows the Admin blur/glass customisation dataset
// exactly like the --glass-blur token cascade.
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
  card: "bg-[var(--nav-glass-fill)]",
  nav: "bg-[var(--nav-glass-fill)]",
  rail: "bg-[var(--rail-glass-fill)]",
  popup: "bg-[var(--nav-glass-fill)]",
} as const;

export type FrostGlassVariant = keyof typeof VARIANT_FILL;

// One shared observer for every glass surface: 100+ cards each running
// their own MutationObserver (and re-rendering on any dataset change)
// was a real speed drag. Listeners are notified only when the blur
// value actually changes.
const blurListeners = new Set<(blur: number) => void>();
let blurObserver: MutationObserver | null = null;
let currentBlur: number = BLUR_PX.balanced;

function subscribeBlur(listener: (blur: number) => void): () => void {
  blurListeners.add(listener);
  if (!blurObserver) {
    currentBlur = blurFromDataset();
    blurObserver = new MutationObserver(() => {
      const next = blurFromDataset();
      if (next === currentBlur) return;
      currentBlur = next;
      blurListeners.forEach((notify) => notify(next));
    });
    blurObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-glass", "data-blur", "data-glassstyle"],
    });
  }
  listener(currentBlur);
  return () => {
    blurListeners.delete(listener);
    if (blurListeners.size === 0) {
      blurObserver?.disconnect();
      blurObserver = null;
    }
  };
}

export const FrostGlass = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & {
    contentClassName?: string;
    as?: React.ElementType;
    variant?: FrostGlassVariant;
  }
>(({ className, contentClassName = "h-full", as = "div", variant = "card", style, children, ...props }, ref) => {
  const plain = variant === "card" || variant === "popup";
  const [backdropBlur, setBackdropBlur] = React.useState<number>(BLUR_PX.balanced);
  React.useEffect(() => (plain ? undefined : subscribeBlur(setBackdropBlur)), [plain]);

  if (plain) {
    const Tag = as as React.ElementType;
    return (
      <Tag
        ref={ref}
        style={style}
        className={[
          VARIANT_FILL[variant],
          className,
          contentClassName !== "h-full" ? contentClassName : null,
        ]
          .filter(Boolean)
          .join(" ")}
        {...props}
      >
        {children}
      </Tag>
    );
  }

  // The library sets inline position:relative/overflow:hidden/boxShadow,
  // which silently override Tailwind fixed/sticky/overflow/shadow classes
  // (rail, Jam bar and dialog popups rendered in-flow, off-screen).
  // Its style prop spreads after those defaults, so restore the caller's
  // positioning/scroll/shadow centrally for every glass surface.
  const classes = className ?? "";
  const position = /\bfixed\b/.test(classes)
    ? "fixed"
    : /\bsticky\b/.test(classes)
      ? "sticky"
      : /\babsolute\b/.test(classes)
        ? "absolute"
        : undefined;
  const overflowY = classes.includes("overflow-y-auto") ? "auto" : undefined;
  const overflow = classes.includes("overflow-visible") ? "visible" : undefined;

  return (
    <LiquidGlass
      ref={ref}
      as={as}
      style={{
        ...(position ? { position } : null),
        ...(overflowY ? { overflowY } : null),
        ...(overflow ? { overflow } : null),
        ...(classes.includes("shadow-") ? { boxShadow: undefined } : null),
        ...style,
      }}
      className={[VARIANT_FILL[variant], className].filter(Boolean).join(" ")}
      contentClassName={`relative z-10 ${contentClassName}`}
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
