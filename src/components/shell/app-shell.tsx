"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import * as React from "react";

// Jam player/bar lazy: YouTube + room logic must not weigh down
// every page's first load (2027-01-01 speed fix).
const JamHandyBar = dynamic(() => import("@/components/shell/jam-handy-bar").then((m) => m.JamHandyBar), {
  ssr: false,
});
const JamPlayerHost = dynamic(
  () => import("@/components/shell/jam-player-host").then((m) => m.JamPlayerHost),
  { ssr: false },
);

import { InstallPrompt } from "@/components/shell/install-prompt";
import { PullToRefresh } from "@/components/shell/pull-to-refresh";
import { QuickNav } from "@/components/shell/quick-nav";
import { SiteFooter } from "@/components/shell/site-footer";
import { TopBar } from "@/components/shell/top-bar";
import { UI_CONSTANTS } from "@/lib/config/site";
import { loadSiteCustomisation } from "@/lib/data/customisation";
import { ProfileIdentityProvider } from "@/lib/data/profile-identity";
import type { ProfileIdentity } from "@/lib/data/profile-identity-core";

/**
 * App shell: glass top bar, page content, footer pinned to the bottom
 * on short pages (flex column, min-h-dvh), rail/dock quick navigation.
 * Pages render their own <main className="wrap"> inside.
 *
 * Also owns mobile keyboard tracking (ported from legacy site-shell):
 * html.keyboard-open hides the dock/footer instead of letting them
 * float above the keyboard, and --keyboard-inset is published for
 * composers that pin above it.
 */
export function AppShell({
  children,
  initialIdentity = null,
}: {
  children: React.ReactNode;
  initialIdentity?: ProfileIdentity | null;
}) {
  const pathname = usePathname();
  // Admin site customisation (wallpaper + all groups) from the same
  // DB live reads; cached values painted pre-hydration by bootstrap.
  React.useEffect(() => {
    loadSiteCustomisation().catch(() => {
      // Keep cached/default customisation.
    });
  }, []);

  React.useEffect(() => {
    const root = document.documentElement;
    const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "tel", "url", "password", "number"]);
    const isTextField = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      return (
        el.tagName === "TEXTAREA" ||
        el.isContentEditable ||
        (el.tagName === "INPUT" &&
          TEXT_INPUT_TYPES.has(((el as HTMLInputElement).type || "text").toLowerCase()))
      );
    };

    let textFieldFocused = false;
    let maxVisualHeight = window.visualViewport?.height || window.innerHeight;
    const timers: number[] = [];

    const syncKeyboard = () => {
      const vv = window.visualViewport;
      const visualHeight = vv?.height || window.innerHeight;
      if (!textFieldFocused) maxVisualHeight = Math.max(maxVisualHeight, visualHeight);
      const inset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
      root.style.setProperty("--keyboard-inset", `${textFieldFocused ? inset : 0}px`);
      const open =
        textFieldFocused &&
        (inset > UI_CONSTANTS.keyboardMinInsetPx ||
          visualHeight < maxVisualHeight - UI_CONSTANTS.keyboardMinInsetPx);
      root.classList.toggle("keyboard-open", open);
    };

    const onFocusIn = (e: FocusEvent) => {
      if (!isTextField(e.target)) return;
      textFieldFocused = true;
      for (const t of timers) window.clearTimeout(t);
      timers.length = 0;
      syncKeyboard();
      requestAnimationFrame(syncKeyboard);
      for (const ms of UI_CONSTANTS.keyboardFocusSyncMs) timers.push(window.setTimeout(syncKeyboard, ms));
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!isTextField(e.target) || isTextField(e.relatedTarget)) return;
      textFieldFocused = false;
      timers.push(window.setTimeout(syncKeyboard, UI_CONSTANTS.keyboardBlurSyncMs));
    };
    const onOrientation = () => {
      maxVisualHeight = window.innerHeight;
      timers.push(window.setTimeout(syncKeyboard, UI_CONSTANTS.keyboardOrientationSyncMs));
    };

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    window.visualViewport?.addEventListener("resize", syncKeyboard);
    window.visualViewport?.addEventListener("scroll", syncKeyboard);
    window.addEventListener("resize", syncKeyboard);
    window.addEventListener("orientationchange", onOrientation);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      window.visualViewport?.removeEventListener("resize", syncKeyboard);
      window.visualViewport?.removeEventListener("scroll", syncKeyboard);
      window.removeEventListener("resize", syncKeyboard);
      window.removeEventListener("orientationchange", onOrientation);
      for (const t of timers) window.clearTimeout(t);
      root.classList.remove("keyboard-open");
      root.style.removeProperty("--keyboard-inset");
    };
  }, []);

  return (
    <ProfileIdentityProvider initialIdentity={initialIdentity}>
      <div className="flex min-h-dvh flex-col">
        <TopBar />
        <div key={pathname} className="animate-fade w-full flex-1 motion-reduce:animate-none">
          {children}
        </div>
        <SiteFooter />
        <QuickNav />
        <PullToRefresh />
        <InstallPrompt />
        <JamHandyBar />
        <JamPlayerHost />
      </div>
    </ProfileIdentityProvider>
  );
}
