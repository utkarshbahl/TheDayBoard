"use client";

// Native browser dropdown everywhere (2027-01-01): no custom
// listbox. The browser owns opening/closing, so nothing scroll-locks
// or hides the rail/nav while a dropdown is open. Central styling
// only; the option list itself is the default browser UI.
import type * as React from "react";

import { cn } from "@/lib/utils";

export function NativeSelect({
  value,
  onValueChange,
  placeholder,
  className,
  children,
  ...props
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange"> & {
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <select
      {...props}
      value={value ?? ""}
      onChange={(event) => onValueChange?.(event.target.value)}
      className={cn(
        "h-[var(--control-height)] w-full rounded-full border border-border bg-cobalt-inner px-[var(--button-pad-x)] text-[length:var(--type-body-lg)] font-semibold text-cobalt-text shadow-depth-inner outline-none focus-visible:border-cobalt-cta focus-visible:ring-[length:var(--dimension-dot)] focus-visible:ring-cobalt-cta/25 disabled:cursor-not-allowed disabled:opacity-55 max700:text-base",
        value ? null : "text-cobalt-muted/70",
        className,
      )}
    >
      {placeholder ? (
        <option value="" disabled hidden>
          {placeholder}
        </option>
      ) : null}
      {children}
    </select>
  );
}
