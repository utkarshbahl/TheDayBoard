"use client";

import { Moon, Sun } from "lucide-react";
import * as React from "react";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

import { usePrefs } from "@/lib/store/prefs";
import { cn } from "@/lib/utils";

/**
 * Legacy theme pill: 13px dot (filled in light, hollow ring in dusk)
 * + sentence-case Dark/Light, 700 11.75px, h38 pad 8/16, card fill.
 * <=700px h34 pad 4/12; <=560px 34px wide, dot only. Hidden entirely
 * when Admin theme_enabled=false (html[data-theme-enabled="false"],
 * set pre-paint from the dayboard-theme-enabled cache and confirmed
 * by loadSiteCustomisation).
 */
export function ThemeToggle({ className }: { className?: string }) {
  const resolvedTheme = usePrefs((s) => s.resolvedTheme);
  const toggleTheme = usePrefs((s) => s.toggleTheme);
  const [mounted, setMounted] = React.useState(false);
  const [themeEnabled, setThemeEnabled] = React.useState(true);

  React.useEffect(() => {
    setMounted(true);
    const root = document.documentElement;
    const sync = () => {
      let enabled = root.dataset.themeEnabled !== "false";
      try {
        if (localStorage.getItem(STORAGE_KEYS.themeEnabled) === "false") enabled = false;
      } catch {
        /* dataset value stands */
      }
      setThemeEnabled(enabled);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme-enabled"] });
    return () => observer.disconnect();
  }, []);

  if (mounted && !themeEnabled) return null;

  const isDusk = resolvedTheme === "dusk";
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label="Toggle theme"
      aria-pressed={mounted ? isDusk : undefined}
      className={cn(
        "inline-flex h-[38px] shrink-0 items-center justify-center gap-2 rounded-full border border-border bg-[var(--glass-fill)] px-4 py-2 text-[0.73438rem] leading-none font-bold whitespace-nowrap text-cobalt-text shadow-depth-control backdrop-blur-[16px] backdrop-saturate-125 transition-colors duration-150 hover:border-cobalt-cta active:translate-y-px",
        "max-[700px]:h-[34px] max-[700px]:px-3 max-[700px]:py-1",
        "max-[560px]:w-[34px] max-[560px]:px-0",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-[13px] shrink-0 rounded-full",
          mounted && !isDusk ? "bg-cobalt-text" : "border-2 border-cobalt-text bg-transparent",
        )}
      />
      <span className="max-[560px]:hidden">{mounted ? (isDusk ? "Dark" : "Light") : "Dark"}</span>
    </button>
  );
}
