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
        "flex h-11 w-full min-w-0 rounded-full border border-border bg-cobalt-inner px-5 py-2 text-base text-cobalt-text max-[700px]:text-[16px] shadow-depth-inner transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-cobalt-muted/70 focus-visible:border-cobalt-cta focus-visible:ring-[3px] focus-visible:ring-cobalt-cta/25 disabled:cursor-not-allowed disabled:opacity-55 aria-[invalid=true]:border-cobalt-error",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
