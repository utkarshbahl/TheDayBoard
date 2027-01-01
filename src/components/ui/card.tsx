import * as React from "react";

import { FrostGlass } from "@/components/ui/liquid-glass";
import { cn } from "@/lib/utils";

/**
 * Glass card: central FrostGlass fill (one layer only — stacking
 * fills made a dark bubble), hairline border, 28px radius, clean
 * depth shadow — Tailwind utilities only, no custom card CSS.
 */
const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <FrostGlass
      ref={ref}
      className={cn(
        "glass-card rounded-[var(--radius)] border border-border text-card-foreground shadow-depth transition-[transform,box-shadow] duration-[var(--motion-base)] hover:-translate-y-1 hover:shadow-depth-hover active:scale-[0.99] motion-reduce:transform-none",
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = "Card";

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex flex-col gap-1.5 p-[var(--card-pad)] pb-0 max700:p-[var(--card-pad-mobile)] max700:pb-0",
        className,
      )}
      {...props}
    />
  ),
);
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "text-[length:var(--type-card)] leading-[var(--leading-tight)] font-extrabold tracking-[length:var(--tracking-tight)]",
        className,
      )}
      {...props}
    />
  ),
);
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "text-[length:var(--type-small)] leading-[var(--leading-copy)] text-cobalt-muted",
        className,
      )}
      {...props}
    />
  ),
);
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("p-[var(--card-pad)] max700:p-[var(--card-pad-mobile)]", className)}
      {...props}
    />
  ),
);
CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex items-center gap-2 p-[var(--card-pad)] pt-0 max700:p-[var(--card-pad-mobile)] max700:pt-0",
        className,
      )}
      {...props}
    />
  ),
);
CardFooter.displayName = "CardFooter";

export { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle };
