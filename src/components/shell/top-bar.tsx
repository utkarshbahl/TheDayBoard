"use client";

import { ChevronDown, Home, Search } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import { Brand, BrandMark } from "@/components/shell/brand";

// Search dialog (Radix dialog + entries) loads on first open only;
// the button + Ctrl/Cmd+K listener below are all first paint needs.
const QuickSearch = dynamic(() => import("@/components/shell/quick-search").then((m) => m.QuickSearch), {
  ssr: false,
});

import { ThemeToggle } from "@/components/shell/theme-toggle";
import { FrostGlass } from "@/components/ui/liquid-glass";
import { IconTooltip } from "@/components/ui/tooltip";
import { ROUTES } from "@/lib/config/routes";
import { isActivePath } from "@/lib/config/site";
import { useNavItems } from "@/lib/data/nav-config";
import { useProfileIdentity } from "@/lib/data/profile-identity";
import { lockScroll } from "@/lib/scroll-lock";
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
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchMounted, setSearchMounted] = React.useState(false);
  const openSearch = React.useCallback(() => {
    setSearchMounted(true);
    setSearchOpen(true);
  }, []);
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchMounted(true);
        setSearchOpen((value) => !value);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  const headerRef = React.useRef<HTMLElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close menu on route change
  React.useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (!menuOpen) return;
    // Popup rule: background scroll locks while the menu bubble is
    // open. Lock on <html> via lockScroll — body overflow hidden
    // un-sticks the sticky bar and the nav disappears.
    const unlockScroll = lockScroll();
    const onPointerDown = (event: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      unlockScroll();
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header
      ref={headerRef}
      className="sticky top-[calc(var(--safe-top)+var(--topbar-offset))] z-[var(--z-nav)] mx-auto mt-[calc(var(--safe-top)+var(--topbar-margin))] w-fit max-w-[min(calc(100%-var(--dimension-inset-xl)),var(--container))] max900:w-[calc(100%-(2*var(--mobile-gutter)))] max700:top-[calc(var(--safe-top)+var(--topbar-offset-mobile))] max700:mt-[calc(var(--safe-top)+var(--topbar-offset-mobile))]"
    >
      <FrostGlass
        as="nav"
        variant="nav"
        aria-label="Navigation"
        className="rounded-[var(--radius)] border border-border shadow-depth-nav"
        contentClassName="flex h-[var(--topbar-height)] items-center gap-[var(--space-6xl)] px-[max(var(--corner-clearance),var(--dimension-inset))] max900:gap-2.5 max700:h-[var(--topbar-height-mobile)] max700:gap-1.5 max700:px-[var(--space-md)] max700:py-1"
      >
        {/* <=700px: circular home button, left of the campus pill. */}
        <Link
          href={ROUTES.home}
          aria-label="Home"
          title="Home"
          aria-current={pathname === "/" ? "page" : undefined}
          className="hidden size-10 shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-text shadow-depth-control transition-colors hover:border-cobalt-cta hover:text-cobalt-cta max700:grid"
        >
          <Home aria-hidden className="size-[var(--dimension-icon-sm)]" strokeWidth={1.8} />
        </Link>

        {/* Desktop logo; mobile swaps it for the campus-menu pill. */}
        <span className="shrink-0 max900:hidden">
          <Brand showName={false} boxed />
        </span>
        <button
          ref={toggleRef}
          type="button"
          aria-label="Campus menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls="campusMenu"
          onClick={() => setMenuOpen((open) => !open)}
          className={cn(
            "hidden min-h-[var(--dimension-pill)] shrink-0 items-center gap-[var(--space-md)] rounded-full border border-border bg-[image:var(--glass-fill)] py-1 pr-[var(--space-md)] pl-[var(--space-xs)] text-cobalt-text shadow-depth transition-colors hover:border-cobalt-cta max900:inline-flex max700:gap-[var(--space-xs)] max700:pr-[var(--space-sm)]",
            menuOpen && "border-cobalt-cta",
          )}
        >
          <BrandMark />
          <span
            aria-hidden
            className={cn(
              "grid size-[var(--dimension-icon-xl)] shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] max700:size-[var(--dimension-icon-md)]",
              menuOpen && "border-transparent bg-cobalt-badge text-cobalt-badge-ink",
            )}
          >
            <ChevronDown
              className={cn(
                "size-[var(--dimension-icon-xs)] transition-transform duration-[var(--motion-fast)]",
                menuOpen && "rotate-180",
              )}
              strokeWidth={2}
            />
          </span>
        </button>

        {/* Desktop / tablet nav links. */}
        <div className="flex min-w-0 items-center gap-[var(--nav-link-gap)] max900:hidden">
          {navItems.map((item) => {
            const active = isActivePath(pathname, item.path);
            return (
              <Link
                key={item.id}
                href={item.path}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "nav-link rounded-full px-[var(--nav-link-pad-x)] py-[var(--nav-link-pad-y)] text-[length:var(--type-small)] leading-[var(--leading-snug)] font-medium tracking-[length:var(--tracking-tight)] whitespace-nowrap nav-case transition-colors duration-[var(--motion-fast)]",
                  active ? "font-extrabold text-cobalt-cta" : "text-cobalt-text hover:text-cobalt-cta",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        {/* Actions: search, then legacy order profile, theme. */}
        <div className="ml-auto flex shrink-0 items-center gap-2 min901:max1200:gap-[var(--space-md)] max700:gap-[var(--space-xs)]">
          <IconTooltip label="Search (Ctrl+K)">
            <button
              type="button"
              aria-label="Search"
              aria-keyshortcuts="Control+K Meta+K"
              title="Search (Ctrl+K)"
              onClick={openSearch}
              className="grid size-[var(--dimension-control)] shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-text shadow-depth-control transition-[border-color,transform] duration-[var(--motion-fast)] hover:-translate-y-px hover:border-cobalt-cta hover:text-cobalt-cta motion-reduce:transform-none"
            >
              <Search aria-hidden className="size-[var(--dimension-icon-sm)]" strokeWidth={1.8} />
            </button>
          </IconTooltip>
          {searchMounted ? <QuickSearch open={searchOpen} onOpenChange={setSearchOpen} hideTrigger /> : null}
          {identity ? (
            <IconTooltip label={`Profile (${identity.label})`}>
              <Link
                href={ROUTES.profile}
                aria-label={`Profile for ${identity.label}`}
                title={`Edit profile (${identity.label})`}
                aria-current={isActivePath(pathname, ROUTES.profile) ? "page" : undefined}
                className="group grid size-[var(--dimension-control)] shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-text shadow-depth-control transition-[border-color,transform] duration-[var(--motion-fast)] hover:-translate-y-px hover:border-cobalt-cta motion-reduce:transform-none max700:size-[var(--dimension-control)]"
              >
                <span
                  aria-hidden
                  className="grid size-[var(--dimension-avatar-sm)] place-items-center overflow-hidden rounded-full border border-cobalt-cta bg-[image:var(--glass-fill)] text-[length:var(--type-micro)] leading-none font-bold transition-transform duration-[var(--motion-base)] group-hover:scale-110 motion-reduce:transform-none max700:size-[var(--dimension-avatar-sm)]"
                >
                  {identity.avatarUrl ? (
                    // biome-ignore lint/performance/noImgElement: Google/Supabase avatar URLs
                    <img src={identity.avatarUrl} alt="" className="size-full object-cover" />
                  ) : (
                    identity.initials
                  )}
                </span>
              </Link>
            </IconTooltip>
          ) : null}
          <ThemeToggle />
        </div>
      </FrostGlass>

      {/* Mobile menu: full-width two-column bubble under the bar
          (legacy .campus-menu-bubble: inset 12, max-w 1160, p14). */}
      {menuOpen ? (
        <div
          id="campusMenu"
          className="animate-rise motion-reduce:animate-none fixed inset-x-3 top-[calc(var(--safe-top)+var(--topbar-offset)+var(--topbar-height)+var(--dimension-inset-sm))] z-[var(--z-overlay)] mx-auto max-h-[calc(100dvh-var(--safe-top)-var(--topbar-offset)-var(--topbar-height)-var(--dimension-inset-xl))] w-auto max-w-[var(--dimension-container)] overflow-y-auto overscroll-contain min901:hidden max900:max-h-[calc(100dvh-var(--safe-top)-var(--topbar-offset)-var(--topbar-height)-var(--dock-height)-var(--dock-offset)-env(safe-area-inset-bottom)-var(--dimension-inset-lg))] max700:top-[calc(var(--safe-top)+var(--topbar-offset-mobile)+var(--topbar-height-mobile)+var(--dimension-inset-sm))] max700:max-h-[calc(100dvh-var(--safe-top)-var(--topbar-offset-mobile)-var(--topbar-height-mobile)-var(--dock-height)-var(--dock-offset)-env(safe-area-inset-bottom)-var(--dimension-inset-lg))]"
        >
          <nav
            aria-label="Navigation"
            data-keep-inner
            className="glass grid grid-cols-2 gap-2 p-[var(--space-xl)] shadow-depth-overlay backdrop-filter-[var(--glass-blur)] max380:grid-cols-1"
          >
            <span className="col-span-full mx-[var(--space-xs)] mt-[var(--space-3xs)] mb-1 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted uppercase">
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
                    "flex min-h-[var(--dimension-logo-lg)] items-center gap-[var(--space-md)] rounded-[var(--radius)] border border-border bg-[image:var(--glass-fill)] px-[var(--space-md)] py-2 text-[length:var(--type-small)] font-bold whitespace-nowrap transition-colors hover:border-cobalt-cta",
                    active ? "border-transparent text-cobalt-cta" : "text-cobalt-text",
                  )}
                >
                  <span
                    aria-hidden
                    className="grid size-[var(--dimension-avatar)] shrink-0 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-cta"
                  >
                    <Icon className="size-[var(--dimension-icon-md)]" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1 truncate uppercase">{item.label}</span>
                  <span
                    aria-hidden
                    className="mr-[var(--space-2xs)] size-[var(--dimension-dot-lg)] shrink-0 rotate-45 border-t-[length:var(--dimension-hairline-lg)] border-r-[length:var(--dimension-hairline-lg)] border-cobalt-muted"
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
