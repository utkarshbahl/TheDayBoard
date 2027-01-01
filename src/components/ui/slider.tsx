"use client";

import * as SliderPrimitive from "@radix-ui/react-slider";
import * as React from "react";

import { cn } from "@/lib/utils";

/** Central Radix slider: Cobalt track/range/thumb from tokens. */
const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    className={cn(
      "relative flex min-h-11 w-full touch-none items-center select-none data-[disabled]:opacity-55",
      className,
    )}
    {...props}
  >
    <SliderPrimitive.Track className="relative h-[var(--space-xs)] grow overflow-hidden rounded-full bg-cobalt-inner">
      <SliderPrimitive.Range className="absolute h-full bg-cobalt-cta" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb className="block size-[var(--switch-knob)] rounded-full border border-cobalt-hairline bg-cobalt-cta shadow-depth-control outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta" />
  </SliderPrimitive.Root>
));
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
