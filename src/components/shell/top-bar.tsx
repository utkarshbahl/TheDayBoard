"use client";

import { ChevronDown, Home } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { Brand, BrandMark } from "@/components/shell/brand";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { isActivePath } from "@/lib/config/site";
import { useNavItems } from "@/lib/data/nav-config";
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { cn } from "@/lib/utils";

/**
 * Glass top bar. Desktop (>900px): logo, nav links with tight
 * growing underline, then [profile][theme]. Mobile (<=900px): the
 * logo+chevron campus-menu pill on the LEFT (no hamburger on the
 * right), plus a circular home button left of it at <=700px; the
 * menu opens as a full-width two-column bubble under the bar.
 * There is deliberately NO Sign-in button in the nav (v1031) —
 * signed-out visitors use the sign-in page itself.
 */
export function TopBar() {
  const pathname = usePathname() ?? "/";
  const identity = useProfileIdentity();
  const navItems = useNavItems();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const headerRef = React.useRef<HTMLElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close menu on route change
  React.useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header
      ref={headerRef}
      className="sticky top-[calc(var(--safe-top)+var(--topbar-offset))] z-40 mx-auto mt-[calc(var(--safe-top)+var(--topbar-margin))] w-fit max-w-[min(calc(100%-32px),var(--container))] max-[900px]:w-[calc(100%-(2*var(--mobile-gutter)))] max-[900px]:max-w-none max-[900px]:max-w-none max-[700px]:top-[calc(var(--safe-top)+var(--topbar-offset-mobile))] max-[700px]:mt-[calc(var(--safe-top)+var(--topbar-offset-mobile))]"
    >
      <nav
        aria-label="Navigation"
        className="glass-nav flex h-[var(--topbar-height)] items-center gap-[18px] px-[max(var(--corner-clearance),12px)] max-[900px]:gap-2.5 max-[700px]:h-[var(--topbar-height-mobile)] max-[700px]:gap-1.5 max-[700px]:px-[10px] max-[700px]:py-1"
      >
        {/* <=700px: circular home button, left of the campus pill. */}
        <Link
          href="/"
          aria-label="Home"
          title="Home"
          aria-current={pathname === "/" ? "page" : undefined}
          className="hidden size-10 shrink-0 place-items-center rounded-full border border-border bg-[var(--glass-fill)] glass-blur text-cobalt-text shadow-depth-control glass-blur transition-colors hover:border-cobalt-cta hover:text-cobalt-cta max-[700px]:grid"
        >
          <Home aria-hidden className="size-[15px]" strokeWidth={1.8} />
        </Link>

        {/* Desktop logo; mobile swaps it for the campus-menu pill. */}
        <span className="grid size-[var(--logo-box)] shrink-0 place-items-center rounded-[var(--radius-inner)] border border-border bg-[var(--glass-fill)] glass-blur shadow-depth-control max-[900px]:hidden">
          <Brand showName={false} />
        </span>
        <button
          type="button"
          aria-label="Campus menu"
          aria-haspopup="true"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className={cn(
            "hidden min-h-[42px] shrink-0 items-center gap-[9px] rounded-full border border-border bg-[var(--glass-fill)] glass-blur py-1 pr-[10px] pl-[5px] text-cobalt-text shadow-depth glass-blur transition-colors hover:border-cobalt-cta max-[900px]:inline-flex max-[700px]:min-h-10 max-[700px]:gap-[5px] max-[700px]:pr-[7px]",
            menuOpen && "border-cobalt-cta",
          )}
        >
          <BrandMark />
          <span
            aria-hidden
            className={cn(
              "grid size-[22px] shrink-0 place-items-center rounded-full border border-border bg-cobalt-inner max-[700px]:size-[18px]",
              menuOpen && "border-transparent bg-cobalt-badge text-cobalt-badge-ink",
            )}
          >
            <ChevronDown
              className={cn("size-[14px] transition-transform duration-150", menuOpen && "rotate-180")}
              strokeWidth={2}
            />
          </span>
        </button>

        {/* Desktop / tablet nav links. */}
        <div className="flex min-w-0 flex-1 items-center justify-between gap-[var(--nav-link-gap)] max-[900px]:hidden">
          {navItems.map((item) => {
            const active = isActivePath(pathname, item.path);
            return (
              <Link
                key={item.id}
                href={item.path}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "nav-link rounded-full px-[calc(9px*var(--spacing-scale,1))] py-[calc(7px*var(--spacing-scale,1))] text-[0.8225rem] leading-[1.15] font-medium tracking-[-0.5px] whitespace-nowrap nav-case transition-colors duration-150 max-[1200px]:px-[9px]",
                  active ? "font-extrabold text-cobalt-cta" : "text-cobalt-text hover:text-cobalt-cta",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        {/* Actions, legacy order: profile first, then theme. */}
        <div className="ml-auto flex shrink-0 items-center gap-2 min-[901px]:max-[1200px]:gap-[10px] max-[700px]:gap-[6px]">
          {identity ? (
            <Link
              href="/profile"
              aria-label={`Profile for ${identity.label}`}
              title={`Edit profile (${identity.label})`}
              aria-current={isActivePath(pathname, "/profile") ? "page" : undefined}
              className="grid size-[36px] shrink-0 place-items-center rounded-full border border-border bg-[var(--glass-fill)] glass-blur text-cobalt-text shadow-depth-control transition-colors hover:border-cobalt-cta max-[700px]:size-[36px]"
            >
              <span
                aria-hidden
                className="grid size-[25px] place-items-center overflow-hidden rounded-full border border-cobalt-cta bg-cobalt-card text-[0.5625rem] leading-none font-bold max-[700px]:size-[25px]"
              >
                {identity.avatarUrl ? (
                  // biome-ignore lint/performance/noImgElement: Google/Supabase avatar URLs
                  <img src={identity.avatarUrl} alt="" className="size-full object-cover" />
                ) : (
                  identity.initials
                )}
              </span>
            </Link>
          ) : null}
          <ThemeToggle />
        </div>
      </nav>

      {/* Mobile menu: full-width two-column bubble under the bar
          (legacy .campus-menu-bubble: inset 12, max-w 1160, p14). */}
      {menuOpen ? (
        <div className="fixed inset-x-3 top-[calc(var(--safe-top)+var(--topbar-offset)+var(--topbar-height)+8px)] z-50 mx-auto max-h-[calc(100dvh-var(--safe-top)-var(--topbar-offset)-var(--topbar-height)-32px)] w-auto max-w-[1160px] overflow-y-auto overscroll-contain min-[901px]:hidden max-[700px]:top-[calc(var(--safe-top)+var(--topbar-offset-mobile)+var(--topbar-height-mobile)+8px)] max-[700px]:max-h-[calc(100dvh-var(--safe-top)-var(--topbar-offset-mobile)-var(--topbar-height-mobile)-var(--dock-height)-var(--dock-offset)-env(safe-area-inset-bottom)-24px)]">
          <nav
            aria-label="Navigation"
            className="glass grid grid-cols-2 gap-2 p-[14px] max-[380px]:grid-cols-1"
          >
            <span className="col-span-full mx-[6px] mt-[2px] mb-1 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted uppercase">
              Menu
            </span>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActivePath(pathname, item.path);
              return (
                <Link
                  key={item.id}
                  href={item.path}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    "flex min-h-[52px] items-center gap-[10px] rounded-[var(--radius)] border border-border bg-cobalt-inner px-[9px] py-2 text-[0.7625rem] font-bold whitespace-nowrap transition-colors hover:bg-cobalt-inner-hover",
                    active ? "border-transparent text-cobalt-cta" : "text-cobalt-text",
                  )}
                >
                  <span
                    aria-hidden
                    className="grid size-[30px] shrink-0 place-items-center rounded-full border border-border bg-cobalt-inner text-cobalt-cta"
                  >
                    <Icon className="size-[18px]" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1 truncate uppercase">{item.label}</span>
                  <span
                    aria-hidden
                    className="mr-[3px] size-[7px] shrink-0 rotate-45 border-t-[1.5px] border-r-[1.5px] border-cobalt-muted"
                  />
                </Link>
              );
            })}
          </nav>
        </div>
      ) : null}
    </header>
  );
}
