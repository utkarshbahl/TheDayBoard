"use client";

// Customisation: only what the prefs store actually supports —
// theme only (3D depth toggle removed user-side; depth stays on). Legacy glow/border/glass groups are
// Admin sitewide settings (scripts/site-customisation.js), not a
// per-user choice, and there is no personal wallpaper for normal
// users, so no such controls are offered here.
import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type ThemePreference, usePrefs } from "@/lib/store/prefs";
import { cn } from "@/lib/utils";

const THEME_OPTIONS: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dusk", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

export function CustomisationCard() {
  const theme = usePrefs((state) => state.theme);
  const setTheme = usePrefs((state) => state.setTheme);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <Card className="glass">
      <CardHeader>
        <CardTitle>Customisation</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-2">
          <p id="profile-theme-label" className="text-sm font-extrabold">
            Theme
          </p>
          <fieldset
            aria-labelledby="profile-theme-label"
            className="flex min-w-0 flex-wrap gap-1 rounded-full border border-border bg-cobalt-inner p-1 shadow-depth-inner"
          >
            {THEME_OPTIONS.map(({ value, label, Icon }) => {
              const selected = mounted && theme === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setTheme(value)}
                  className={cn(
                    "inline-flex h-[var(--pill-height)] min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-bold whitespace-nowrap transition-colors duration-[var(--motion-fast)] outline-none focus-visible:outline-2 focus-visible:outline-cobalt-cta",
                    selected
                      ? "bg-cobalt-cta text-cobalt-cta-ink shadow-depth-control"
                      : "text-cobalt-muted hover:bg-cobalt-inner-hover hover:text-cobalt-text",
                  )}
                >
                  <Icon aria-hidden className="size-4 shrink-0" />
                  {label}
                </button>
              );
            })}
          </fieldset>
        </div>

      </CardContent>
    </Card>
  );
}
