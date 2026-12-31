"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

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
    <nav
      aria-label="Quick navigation"
      className={cn(
        "glass-nav app-dock fixed z-40",
        // Desktop rail
        "top-1/2 left-[var(--rail-offset)] grid w-[var(--rail-width)] -translate-y-1/2 gap-[var(--rail-gap)] p-[var(--rail-pad)]",
        // Mobile dock
        "max-[900px]:top-auto max-[900px]:bottom-[calc(var(--dock-offset)+env(safe-area-inset-bottom))] max-[900px]:left-1/2 max-[900px]:flex max-[900px]:h-[var(--dock-height)] max-[900px]:w-[min(var(--dock-width),calc(100vw-(2*var(--mobile-gutter))))] max-[900px]:-translate-x-1/2 max-[900px]:translate-y-0 max-[900px]:items-stretch max-[900px]:gap-[3px] max-[900px]:p-1.5",
      )}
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
                  "relative mx-auto grid size-[var(--rail-item)] place-items-center rounded-full text-[0.8125rem] font-extrabold no-underline transition-colors duration-150",
                  "max-[900px]:mx-0 max-[900px]:h-auto max-[900px]:w-auto max-[900px]:min-w-0 max-[900px]:flex-1 max-[900px]:flex-col max-[900px]:gap-0.5 max-[900px]:px-0.5 max-[900px]:py-1",
                  active
                    ? "text-cobalt-cta"
                    : "text-cobalt-muted hover:bg-[var(--glass-fill)] glass-blur hover:text-cobalt-text",
                )}
              >
                <Icon aria-hidden className="size-[var(--rail-icon)]" strokeWidth={1.7} />
                <span className="dock-label hidden max-w-full truncate text-[0.53125rem] leading-none tracking-normal uppercase max-[900px]:block">
                  {item.label}
                </span>
              </Link>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              sideOffset={13}
              className="rounded-full px-3 py-[9px] text-[0.73438rem] font-extrabold uppercase max-[900px]:hidden"
            >
              {item.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
