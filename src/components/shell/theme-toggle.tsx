"use client";

import { Moon, Sun } from "lucide-react";
import * as React from "react";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

import { usePrefs } from "@/lib/store/prefs";
import { cn } from "@/lib/utils";

/**
 * Live screenshot wins: Moon/Sun icon + nav-case label (DARK caps
 * when Admin navcase=caps, sentence case when normal). Hidden when
 * Admin theme_enabled=false.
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
        "inline-flex h-[var(--dimension-control-lg)] shrink-0 items-center justify-center gap-2 rounded-full border border-border bg-[var(--glass-fill)] glass-blur px-4 py-2 text-[length:var(--type-meta)] leading-none font-bold whitespace-nowrap text-cobalt-text shadow-depth-control transition-colors duration-[var(--motion-fast)] hover:border-cobalt-cta active:translate-y-px",
        "max700:h-[var(--dimension-control-sm)] max700:px-3 max700:py-1",
        "max560:w-[var(--dimension-control-sm)] max560:px-0",
        className,
      )}
    >
      {isDusk ? (
        <Moon
          aria-hidden
          className="size-[var(--dimension-icon-sm)] shrink-0 text-cobalt-cta"
          strokeWidth={2}
        />
      ) : (
        <Sun
          aria-hidden
          className="size-[var(--dimension-icon-sm)] shrink-0 text-cobalt-cta"
          strokeWidth={2}
        />
      )}
      <span className="nav-case max560:hidden" suppressHydrationWarning>
        {isDusk ? "Dark" : "Light"}
      </span>
    </button>
  );
}
