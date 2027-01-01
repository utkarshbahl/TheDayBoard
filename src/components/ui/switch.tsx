"use client";

import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as React from "react";

import { cn } from "@/lib/utils";

/** Pill switch exact legacy toggle-check: 56x32 track, 20px knob,
 * checked = badge track + CTA knob, unchecked = clear track +
 * muted knob. Sizes from central --switch-* tokens. */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-[var(--switch-height)] w-[var(--switch-width)] shrink-0 cursor-pointer items-center rounded-full border border-[color-mix(in_srgb,var(--cobalt-muted)_42%,transparent)] bg-transparent px-[var(--switch-knob-inset)] shadow-depth-control transition-colors duration-[var(--motion-fast)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta disabled:cursor-not-allowed disabled:opacity-55 data-[state=checked]:border-[color-mix(in_srgb,var(--cobalt-cta)_58%,transparent)] data-[state=checked]:bg-cobalt-badge",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block size-[var(--switch-knob)] rounded-full bg-cobalt-muted shadow-depth-inner transition-[transform,background-color] duration-[var(--motion-fast)] data-[state=checked]:translate-x-[calc(var(--switch-width)-var(--switch-knob)-(2*var(--switch-knob-inset))-(2*var(--dimension-hairline)))] data-[state=checked]:bg-cobalt-cta data-[state=unchecked]:translate-x-0",
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = SwitchPrimitive.Root.displayName;

export { Switch };
