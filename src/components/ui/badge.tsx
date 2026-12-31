import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[var(--radius)] border px-[var(--badge-pad-x)] py-[var(--space-2xs)] text-[length:var(--type-label)] font-bold whitespace-nowrap transition-colors [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-transparent bg-cobalt-badge text-cobalt-badge-ink",
        secondary: "border-border bg-[var(--glass-fill)] glass-blur text-cobalt-muted",
        outline: "border-border bg-transparent text-cobalt-muted",
        alert: "border-transparent bg-alert-bg text-cobalt-alert",
        danger: "border-danger-border bg-danger-bg text-cobalt-error",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
