import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Cobalt button. All buttons dark grey like everything, hover
 * light blue (2027-01-01) — no gradient, no glow.
 * Danger is translucent red, never solid. `default`/`destructive`/
 * `outline` are aliases so shadcn-style call sites keep working.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius)] text-[length:var(--type-small)] font-extrabold tracking-[length:var(--tracking-tight)] leading-[var(--leading-compact)] transition-[background-color,border-color,color,transform] duration-[var(--motion-fast)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta disabled:pointer-events-none disabled:opacity-55 hover:-translate-y-0.5 hover:shadow-depth-hover active:translate-y-px active:scale-[var(--scale-press)] motion-reduce:transform-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary:
          "glass-frost border border-border text-[color:var(--button-ink)] shadow-depth-control hover:border-cobalt-cta hover:text-[color:var(--button-hover-ink)]",
        secondary:
          "glass-frost border border-border text-[color:var(--button-ink)] shadow-depth-control hover:border-cobalt-cta hover:text-[color:var(--button-hover-ink)]",
        ghost:
          "border border-transparent bg-transparent text-cobalt-text hover:border-cobalt-cta hover:bg-cobalt-cta hover:text-cobalt-cta-ink",
        danger:
          "border border-danger-border bg-danger-bg text-cobalt-error shadow-depth-control hover:border-cobalt-error",
      },
      size: {
        compact: "min-h-[calc(var(--control-height)-var(--space-sm))] px-[var(--button-pad-x-sm)]",
        default: "min-h-[var(--control-height)] px-[var(--button-pad-x)]",
        wide: "min-h-[calc(var(--control-height)+var(--space-sm))] px-[var(--space-7xl)] text-[length:var(--type-body)]",
        icon: "size-[var(--icon-button-size)]",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
type ButtonVariantInput = ButtonVariant | "default" | "destructive" | "outline";

const VARIANT_ALIASES: Record<ButtonVariantInput, ButtonVariant> = {
  primary: "primary",
  default: "primary",
  secondary: "secondary",
  outline: "secondary",
  ghost: "ghost",
  danger: "danger",
  destructive: "danger",
};

type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;
type ButtonSizeInput = ButtonSize | "sm" | "lg";

const SIZE_ALIASES: Record<ButtonSizeInput, ButtonSize> = {
  compact: "compact",
  sm: "compact",
  default: "default",
  wide: "wide",
  lg: "wide",
  icon: "icon",
};

export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "color"> {
  variant?: ButtonVariantInput;
  size?: ButtonSizeInput;
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const resolved = VARIANT_ALIASES[variant];
    const resolvedSize = size ? SIZE_ALIASES[size] : undefined;
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        data-variant={resolved}
        data-size={size ?? "default"}
        className={cn(buttonVariants({ variant: resolved, size: resolvedSize }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
