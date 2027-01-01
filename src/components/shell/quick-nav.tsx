"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { FrostGlass } from "@/components/ui/liquid-glass";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DOCK_ITEMS, isActivePath } from "@/lib/config/site";
import { cn } from "@/lib/utils";

/**
 * Quick navigation: icons-only rail (62px, left, vertically centred,
 * hover tooltips) on desktop; centred bottom dock at <=900px
 * (<=700px: h clamp(56px,15vw,62px), w min(320px,100vw-2*gutter),
 * offset 6; 701-900px: h68 offset 10 — via the dock vars in
 * globals.css). Items: Home, Coding, Jam, Profile.
 * Hidden while the mobile keyboard is open (globals.css .app-dock rule).
 */
export function QuickNav() {
  const pathname = usePathname() ?? "/";

  return (
    <FrostGlass
      as="nav"
      variant="rail"
      aria-label="Quick navigation"
      className={cn(
        "app-dock fixed z-[var(--z-nav)] rounded-[var(--radius)] border border-border shadow-depth-nav",
        "top-1/2 left-[var(--rail-offset)] w-[var(--rail-width)] -translate-y-1/2",
        "max900:top-auto max900:bottom-[calc(var(--dock-offset)+env(safe-area-inset-bottom))] max900:left-1/2 max900:h-[var(--dock-height)] max900:w-[min(var(--dock-width),calc(100vw-(2*var(--mobile-gutter))))] max900:-translate-x-1/2 max900:translate-y-0",
      )}
      contentClassName="grid gap-[var(--rail-gap)] p-[var(--rail-pad)] max900:flex max900:items-stretch max900:gap-[var(--space-2xs)] max900:p-1.5"
    >
      {DOCK_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isActivePath(pathname, item.path);
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <Link
                href={item.path}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative mx-auto grid size-[var(--rail-item)] place-items-center rounded-full text-[length:var(--type-small)] font-extrabold no-underline transition-[background-color,color,transform] duration-[var(--motion-base)] active:scale-90 motion-reduce:transform-none",
                  "max900:mx-0 max900:h-auto max900:w-auto max900:min-w-0 max900:flex-1 max900:flex-col max900:gap-0.5 max900:px-0.5 max900:py-1",
                  active
                    ? "bg-cobalt-badge text-cobalt-badge-ink shadow-depth-control"
                    : "text-cobalt-muted hover:bg-[image:var(--glass-fill)] hover:text-cobalt-text",
                )}
              >
                <Icon aria-hidden className={cn("size-[var(--rail-icon)] transition-transform duration-[var(--motion-base)]", active && "scale-125")} strokeWidth={active ? 2.4 : 1.7} />
                <span className="dock-label hidden max-w-full truncate text-[length:var(--type-micro)] leading-none tracking-normal uppercase max900:block">
                  {item.label}
                </span>
              </Link>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              sideOffset={13}
              className="rounded-full px-3 py-[var(--space-md)] text-[length:var(--type-meta)] font-extrabold uppercase max900:hidden"
            >
              {item.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </FrostGlass>
  );
}
