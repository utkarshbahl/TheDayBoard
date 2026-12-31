"use client";

import { Menu, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { Brand } from "@/components/shell/brand";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isActivePath } from "@/lib/config/site";
import { useNavItems } from "@/lib/data/nav-config";
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { cn } from "@/lib/utils";

/**
 * Glass top bar (72px desktop / 64px mobile): logo + name left, nav
 * links with tight growing underline, theme toggle, profile link.
 * There is deliberately NO Sign-in button in the nav (v1031) —
 * signed-out visitors use the sign-in page itself.
 */
export function TopBar() {
  const pathname = usePathname() ?? "/";
  const identity = useProfileIdentity();
  const navItems = useNavItems();

  return (
    <header className="sticky top-[calc(var(--safe-top)+var(--topbar-offset))] z-40 mx-auto mt-[calc(var(--safe-top)+var(--topbar-offset))] w-fit max-w-[calc(100%-32px)] max-[900px]:w-[calc(100%-32px)] max-[700px]:top-[calc(var(--safe-top)+var(--topbar-offset-mobile))] max-[700px]:mt-[calc(var(--safe-top)+var(--topbar-offset-mobile))] max-[700px]:w-[calc(100%-16px)]">
      <nav
        aria-label="Navigation"
        className="glass-nav flex h-[var(--topbar-height)] items-center gap-7 px-4 max-[700px]:h-[var(--topbar-height-mobile)] max-[700px]:gap-2.5 max-[700px]:px-3"
      >
        <Brand showName={false} />

        {/* Desktop / tablet nav links; scrollable row when tight. */}
        <div className="flex min-w-0 items-center justify-center gap-[clamp(2px,0.5vw,8px)] overflow-x-auto [scrollbar-width:none] max-[900px]:hidden [&::-webkit-scrollbar]:hidden">
          {navItems.map((item) => {
            const active = isActivePath(pathname, item.path);
            return (
              <Link
                key={item.id}
                href={item.path}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "nav-link rounded-full px-3.5 py-[7px] text-sm font-medium tracking-wide whitespace-nowrap uppercase outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-cobalt-cta",
                  active ? "font-extrabold text-cobalt-cta" : "text-cobalt-text hover:text-cobalt-cta",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {/* Mobile: every section stays reachable from the menu. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Menu"
              className="grid size-[38px] place-items-center rounded-full border border-border bg-cobalt-inner text-cobalt-text outline-none transition-colors hover:border-cobalt-cta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta min-[901px]:hidden"
            >
              <Menu aria-hidden className="size-[18px]" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = isActivePath(pathname, item.path);
                return (
                  <DropdownMenuItem key={item.id} asChild>
                    <Link
                      href={item.path}
                      aria-current={active ? "page" : undefined}
                      className={cn(active && "text-cobalt-cta")}
                    >
                      <Icon aria-hidden />
                      {item.label}
                    </Link>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <ThemeToggle />

          {identity ? (
          <Link
            href="/profile"
            aria-label="Profile"
            aria-current={isActivePath(pathname, "/profile") ? "page" : undefined}
            className={cn(
              "grid size-[38px] shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-cobalt-inner outline-none transition-colors hover:border-cobalt-cta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta",
              isActivePath(pathname, "/profile") ? "text-cobalt-cta" : "text-cobalt-text",
            )}
          >
            {identity?.avatarUrl ? (
              // biome-ignore lint/performance/noImgElement: Google/Supabase avatar URLs
              <img
                src={identity.avatarUrl}
                alt=""
                className="size-full rounded-full object-cover"
              />
            ) : identity?.initials ? (
              <span aria-hidden className="text-xs font-extrabold">
                {identity.initials}
              </span>
            ) : (
              <User aria-hidden className="size-[18px]" />
            )}
          </Link>
          ) : null}
        </div>
      </nav>
    </header>
  );
}
