"use client";

import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as React from "react";

import { cn } from "@/lib/utils";

/** Pill switch (legacy toggle-check dimensions: 56×32 track, 24px knob). */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full border border-border bg-cobalt-inner px-[3px] shadow-depth-inner transition-colors duration-150 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta disabled:cursor-not-allowed disabled:opacity-55 data-[state=checked]:border-transparent data-[state=checked]:bg-cobalt-cta",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block size-6 rounded-full bg-cobalt-muted shadow-depth-control transition-[transform,background-color] duration-150 data-[state=checked]:translate-x-[26px] data-[state=checked]:bg-cobalt-cta-ink data-[state=unchecked]:translate-x-0",
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = SwitchPrimitive.Root.displayName;

export { Switch };
