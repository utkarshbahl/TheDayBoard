"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import * as React from "react";

import { cn } from "@/lib/utils";

const TooltipProvider = TooltipPrimitive.Provider;
const Tooltip = TooltipPrimitive.Root;
const TooltipTrigger = TooltipPrimitive.Trigger;

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 10, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "animate-pop motion-reduce:animate-none z-[var(--z-dropdown)] rounded-full border border-cobalt-cta bg-[image:var(--glass-fill)] px-3.5 py-2 text-[length:var(--type-small)] font-extrabold whitespace-nowrap text-popover-foreground shadow-depth-raised backdrop-filter-[var(--glass-blur)]",
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

/**
 * Central icon-button tooltip (existing Radix system, enhanced —
 * Tippy would duplicate it): wrap any icon-only control, label
 * shows on hover/focus, aria-label on the control stays the
 * accessible name. Touch taps still activate the control directly.
 */
export function IconTooltip({
  label,
  side = "bottom",
  sideOffset,
  contentClassName,
  children,
}: {
  label: string;
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={200} skipDelayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} sideOffset={sideOffset} className={contentClassName}>
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Controlled tooltip (Dates day cells): caller owns open/pinned
 * state, content may be multi-line.
 */
export function ControlledTooltip({
  open,
  onOpenChange,
  content,
  contentClassName,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  content: React.ReactNode;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={200} skipDelayDuration={300}>
      <Tooltip open={open} onOpenChange={onOpenChange}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent className={contentClassName}>{content}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
