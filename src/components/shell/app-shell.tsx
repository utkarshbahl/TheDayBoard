"use client";

import * as React from "react";

import { JamHandyBar } from "@/components/shell/jam-handy-bar";
import { QuickNav } from "@/components/shell/quick-nav";
import { SiteFooter } from "@/components/shell/site-footer";
import { TopBar } from "@/components/shell/top-bar";
import { fetchSiteSetting } from "@/lib/data/settings";

const WALLPAPER_THEMES = ["doodle", "plain", "sky", "sage", "blush"] as const;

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
export function AppShell({ children }: { children: React.ReactNode }) {
  // Site wallpaper: Admin-set single source (site_wallpaper_theme),
  // applied to everyone on every page. Cached for the no-flash
  // bootstrap; no personal wallpaper picker.
  React.useEffect(() => {
    let cancelled = false;
    fetchSiteSetting("site_wallpaper_theme")
      .then((value) => {
        if (cancelled) return;
        const theme = WALLPAPER_THEMES.includes(value as (typeof WALLPAPER_THEMES)[number])
          ? (value as string)
          : "doodle";
        document.documentElement.dataset.wallpaper = theme;
        try {
          localStorage.setItem("thedayboard-wallpaper-theme", theme);
        } catch {
          // Cache is best-effort only.
        }
      })
      .catch(() => {
        // Keep the cached/default doodle wallpaper.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    const root = document.documentElement;
    const KEYBOARD_MIN_INSET_PX = 80;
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
        (inset > KEYBOARD_MIN_INSET_PX || visualHeight < maxVisualHeight - KEYBOARD_MIN_INSET_PX);
      root.classList.toggle("keyboard-open", open);
    };

    const onFocusIn = (e: FocusEvent) => {
      if (!isTextField(e.target)) return;
      textFieldFocused = true;
      syncKeyboard();
      requestAnimationFrame(syncKeyboard);
      for (const ms of [100, 350, 650]) timers.push(window.setTimeout(syncKeyboard, ms));
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!isTextField(e.target) || isTextField(e.relatedTarget)) return;
      textFieldFocused = false;
      timers.push(window.setTimeout(syncKeyboard, 50));
    };
    const onOrientation = () => {
      maxVisualHeight = window.innerHeight;
      timers.push(window.setTimeout(syncKeyboard, 350));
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
    <div className="flex min-h-dvh flex-col">
      <TopBar />
      <div className="w-full flex-1">{children}</div>
      <SiteFooter />
      <QuickNav />
      <JamHandyBar />
    </div>
  );
}
