"use client";

import dynamic from "next/dynamic";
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

// Install prompt + pull-to-refresh are never needed for first paint:
// lazy chunks, loaded after the page is interactive.
const InstallPrompt = dynamic(
  () => import("@/components/shell/install-prompt").then((m) => m.InstallPrompt),
  { ssr: false },
);
const PullToRefresh = dynamic(
  () => import("@/components/shell/pull-to-refresh").then((m) => m.PullToRefresh),
  { ssr: false },
);
// GSAP heading animations: lazy chunk, GSAP itself idle-imported inside.
const GsapSitewide = dynamic(() => import("@/components/ui/gsap").then((m) => m.GsapSitewide), {
  ssr: false,
});
// Lenis smooth scroll: lazy chunk, Lenis itself idle-imported inside.
const SmoothScroll = dynamic(() => import("@/components/ui/lenis").then((m) => m.SmoothScroll), {
  ssr: false,
});
// Tilt + View Transitions: lazy chunk, libraries idle-imported inside.
const GuidedTour = dynamic(() => import("@/components/ui/tour").then((m) => m.GuidedTour), {
  ssr: false,
});
const SitewideEnhancements = dynamic(
  () => import("@/components/ui/enhancements").then((m) => m.SitewideEnhancements),
  { ssr: false },
);

import { QuickNav } from "@/components/shell/quick-nav";
import { SiteFooter } from "@/components/shell/site-footer";
import { TopBar } from "@/components/shell/top-bar";
import { MotionProvider, PageTransition } from "@/components/ui/motion";
import { UI_CONSTANTS } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { loadSiteCustomisation } from "@/lib/data/customisation";
import { ProfileIdentityProvider } from "@/lib/data/profile-identity";
import type { ProfileIdentity } from "@/lib/data/profile-identity-core";
import { useJamPlayerStore } from "@/lib/store/jam-player";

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
  // Jam chunks (YouTube player + room logic) load only when a room
  // is actually live or saved for restore — not on every page.
  const jamRoom = useJamPlayerStore((state) => state.room);
  const [jamSaved, setJamSaved] = React.useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-check saved room whenever the live room changes
  React.useEffect(() => {
    try {
      setJamSaved(Boolean(sessionStorage.getItem(STORAGE_KEYS.jamRoom)));
    } catch {
      setJamSaved(false);
    }
  }, [jamRoom]);
  const jamActive = Boolean(jamRoom) || jamSaved;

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
    <MotionProvider>
      <ProfileIdentityProvider initialIdentity={initialIdentity}>
        <div className="flex min-h-dvh flex-col">
          <TopBar />
          <PageTransition className="w-full flex-1">{children}</PageTransition>
          <SiteFooter />
          <QuickNav />
          <PullToRefresh />
          <GsapSitewide />
          <SmoothScroll />
          <SitewideEnhancements />
          <GuidedTour />
          <InstallPrompt />
          {jamActive ? (
            <>
              <JamHandyBar />
              <JamPlayerHost />
            </>
          ) : null}
        </div>
      </ProfileIdentityProvider>
    </MotionProvider>
  );
}
