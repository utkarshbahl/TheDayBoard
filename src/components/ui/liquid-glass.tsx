// Central frosted glass, plain CSS (2027-01-01 speed fix): the
// liquid-glass library ran an SVG displacement filter + tint layer
// per surface and re-rendered on dataset changes; with displacement
// at 0 it was pure cost. Nav/rail/jam-bar keep real frost via the
// central --glass-blur token (Admin customisation cascade drives
// it); cards/popups use the same fill token with no blur, text
// sharp in front. No hooks, no observers, nothing to re-render.
import * as React from "react";

const VARIANT_FILL = {
  card: "bg-[image:var(--nav-glass-fill)]",
  nav: "bg-[image:var(--nav-glass-fill)] backdrop-filter-[var(--glass-blur)]",
  rail: "bg-[image:var(--rail-glass-fill)] backdrop-filter-[var(--glass-blur)]",
  popup: "bg-[image:var(--nav-glass-fill)]",
} as const;

export type FrostGlassVariant = keyof typeof VARIANT_FILL;

export const FrostGlass = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & {
    contentClassName?: string;
    as?: React.ElementType;
    variant?: FrostGlassVariant;
  }
>(({ className, contentClassName = "h-full", as = "div", variant = "card", children, ...props }, ref) => {
  const Tag = as as React.ElementType;
  return (
    <Tag
      ref={ref}
      className={[VARIANT_FILL[variant], className, contentClassName !== "h-full" ? contentClassName : null]
        .filter(Boolean)
        .join(" ")}
      {...props}
    >
      {children}
    </Tag>
  );
});
FrostGlass.displayName = "FrostGlass";
