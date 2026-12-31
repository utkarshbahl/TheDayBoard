import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 44px pill input on the inner surface. Font is 16px on mobile
 * (globals.css) so iOS never zooms; beside a button it matches the
 * button's 44px height exactly.
 */
const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-[var(--control-height)] w-full min-w-0 rounded-[var(--radius)] border border-border bg-[var(--glass-fill)] glass-blur px-[var(--button-pad-x-sm)] py-[var(--space-sm)] text-[length:var(--type-body-lg)] text-cobalt-text shadow-depth-inner transition-[border-color,box-shadow] duration-[var(--motion-fast)] outline-none placeholder:text-cobalt-muted/70 focus-visible:border-cobalt-cta focus-visible:ring-[length:var(--dimension-dot)] focus-visible:ring-cobalt-cta/25 disabled:cursor-not-allowed disabled:opacity-55 aria-[invalid=true]:border-cobalt-error",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
