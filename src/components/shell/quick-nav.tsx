"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DOCK_ITEMS, isActivePath } from "@/lib/config/site";
import { cn } from "@/lib/utils";

/**
 * Quick navigation: icons-only rail (62px, left, vertically centred,
 * hover tooltips) on desktop; 320×68 centred bottom dock with labels
 * at ≤900px. Items: Home, Coding, Jam, Profile (legacy QUICK_NAVIGATION).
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
        "top-1/2 left-[var(--rail-offset)] grid w-[var(--rail-width)] -translate-y-1/2 gap-[5px] p-2",
        // Mobile dock
        "max-[900px]:top-auto max-[900px]:bottom-[calc(var(--dock-offset)+env(safe-area-inset-bottom))] max-[900px]:left-1/2 max-[900px]:flex max-[900px]:h-[var(--dock-height)] max-[900px]:w-[min(var(--dock-width),calc(100%-32px))] max-[900px]:-translate-x-1/2 max-[900px]:translate-y-0 max-[900px]:items-stretch max-[900px]:gap-[3px] max-[900px]:p-1.5",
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
                  "relative mx-auto grid size-11 place-items-center rounded-full text-[13px] font-extrabold no-underline outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-cobalt-cta",
                  "max-[900px]:mx-0 max-[900px]:h-14 max-[900px]:w-auto max-[900px]:min-w-0 max-[900px]:flex-1 max-[900px]:flex-col max-[900px]:gap-0.5 max-[900px]:px-0.5 max-[900px]:py-1",
                  active
                    ? "text-cobalt-cta"
                    : "text-cobalt-muted hover:bg-cobalt-card hover:text-cobalt-text",
                )}
              >
                <Icon aria-hidden className="size-5" strokeWidth={1.7} />
                <span className="dock-label hidden max-w-full truncate text-[9px] leading-none max-[900px]:block">
                  {item.label}
                </span>
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-[900px]:hidden">
              {item.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
