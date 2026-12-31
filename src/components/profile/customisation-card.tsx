"use client";

// Customisation: only what the prefs store actually supports —
// theme and 3D depth On/Off. Legacy glow/border/glass groups are
// Admin sitewide settings (scripts/site-customisation.js), not a
// per-user choice, and there is no personal wallpaper for normal
// users, so no such controls are offered here.
import { Layers, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { type ThemePreference, usePrefs } from "@/lib/store/prefs";
import { cn } from "@/lib/utils";

const THEME_OPTIONS: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dusk", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

export function CustomisationCard() {
  const theme = usePrefs((state) => state.theme);
  const depth = usePrefs((state) => state.depth);
  const setTheme = usePrefs((state) => state.setTheme);
  const setDepth = usePrefs((state) => state.setDepth);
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

        <div className="flex items-center justify-between gap-4 rounded-[var(--radius-inner)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-extrabold">
              <Layers aria-hidden className="size-4 shrink-0 text-cobalt-cta" />
              3D depth
            </p>
            <p className="mt-0.5 text-[length:var(--type-small)] font-medium text-cobalt-muted">
              Layered depth on cards, controls and popups. Off removes it everywhere, in both themes.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span aria-hidden className="text-[length:var(--type-small)] font-bold text-cobalt-muted">
              {mounted ? (depth ? "On" : "Off") : ""}
            </span>
            <Switch checked={mounted ? depth : true} onCheckedChange={setDepth} aria-label="3D depth" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
