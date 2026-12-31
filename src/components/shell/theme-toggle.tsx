"use client";

import { Moon, Sun } from "lucide-react";
import * as React from "react";

import { usePrefs } from "@/lib/store/prefs";
import { cn } from "@/lib/utils";

/** Pill theme toggle. Label shows the current theme, like legacy. */
export function ThemeToggle({ className }: { className?: string }) {
  const resolvedTheme = usePrefs((s) => s.resolvedTheme);
  const toggleTheme = usePrefs((s) => s.toggleTheme);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const isDusk = resolvedTheme === "dusk";
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label="Toggle theme"
      aria-pressed={mounted ? isDusk : undefined}
      className={cn(
        "inline-flex h-[38px] shrink-0 items-center justify-center gap-2 rounded-full border border-[color-mix(in_srgb,var(--cobalt-cta)_42%,transparent)] bg-cobalt-inner px-4 text-[11px] font-extrabold tracking-[0.5px] uppercase whitespace-nowrap text-cobalt-text transition-colors duration-150 outline-none hover:border-cobalt-cta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta active:translate-y-px max-[560px]:w-[34px] max-[560px]:px-0",
        className,
      )}
    >
      {mounted && !isDusk ? <Sun aria-hidden className="size-4" /> : <Moon aria-hidden className="size-4" />}
      <span className="max-[560px]:hidden">{mounted ? (isDusk ? "Dark" : "Light") : "Dark"}</span>
    </button>
  );
}
