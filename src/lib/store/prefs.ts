import { create } from "zustand";
import { persist } from "zustand/middleware";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

/**
 * User preferences: theme + 3D depth + accessibility (text size,
 * high contrast) + small per-device UI state that has no other
 * central home (Home card sizes, install-prompt visit count).
 * Persisted to localStorage under `thedayboard-prefs`; the root
 * layout's no-flash script reads the same key before first paint and
 * sets html[data-theme] / html[data-depth]. Keep the two in sync.
 * (Text size / contrast are applied by initPrefs after hydration —
 * the no-flash script does not read them yet.)
 *
 * Theme convention (legacy): data-theme="light" | "dusk" on <html>.
 * Depth convention: data-depth="on" | "off" — off removes all depth
 * shadows in both modes (see globals.css).
 * Accessibility conventions: data-text-size="small" | "normal" |
 * "large" | "xlarge" and data-a11y-contrast="high" (absent = normal; separate from Admin data-contrast);
 * the token overrides live in globals.css.
 */

export const PREFS_STORAGE_KEY = STORAGE_KEYS.prefs;

export type ThemePreference = "light" | "dusk" | "system";
export type ResolvedTheme = "light" | "dusk";
export type TextSizePreference = "small" | "normal" | "large" | "xlarge";
export type HomeCardSize = "normal" | "wide";

export const TEXT_SIZE_OPTIONS: readonly { value: TextSizePreference; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "normal", label: "Default" },
  { value: "large", label: "Large" },
  { value: "xlarge", label: "Extra large" },
];

export function sanitiseTextSize(value: unknown): TextSizePreference {
  return value === "small" || value === "large" || value === "xlarge" ? value : "normal";
}

/** Keep only entries with a valid size; anything else drops. */
export function sanitiseHomeCardSizes(value: unknown): Record<string, HomeCardSize> {
  const sizes: Record<string, HomeCardSize> = {};
  if (value && typeof value === "object") {
    for (const [id, size] of Object.entries(value as Record<string, unknown>)) {
      if (size === "wide" || size === "normal") sizes[id] = size;
    }
  }
  return sizes;
}

export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#FBF8FC",
  dusk: "#131316",
};

export function resolveTheme(theme: ThemePreference): ResolvedTheme {
  if (theme !== "system") return theme;
  if (typeof window === "undefined") return "dusk";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dusk" : "light";
}

export interface AccessibilityPrefs {
  textSize: TextSizePreference;
  highContrast: boolean;
}

/** Apply prefs to <html>. Safe to call on the server (no-op). */
export function applyPrefs(
  theme: ThemePreference,
  depth: boolean,
  accessibility?: AccessibilityPrefs,
): ResolvedTheme {
  const resolved = resolveTheme(theme);
  if (typeof document === "undefined") return resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.depth = depth ? "on" : "off";
  if (accessibility) {
    root.dataset.textSize = accessibility.textSize;
    if (accessibility.highContrast) root.dataset.a11yContrast = "high";
    else delete root.dataset.a11yContrast;
  }
  root.style.backgroundColor = THEME_COLORS[resolved];
  root.style.colorScheme = resolved === "dusk" ? "dark" : "light";
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLORS[resolved];
  return resolved;
}

interface PrefsState {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  /** 3D depth on/off. Off removes every depth shadow, both modes. */
  depth: boolean;
  textSize: TextSizePreference;
  highContrast: boolean;
  /** Home dashboard card sizes by widget id (absent = normal). */
  homeCardSizes: Record<string, HomeCardSize>;
  /** Distinct sessions seen, for the install prompt's few-visits gate. */
  visits: number;
  installDismissed: boolean;
  setTheme: (theme: ThemePreference) => void;
  /** Flip between light and dusk based on the currently resolved theme. */
  toggleTheme: () => void;
  setDepth: (depth: boolean) => void;
  toggleDepth: () => void;
  setTextSize: (textSize: TextSizePreference) => void;
  setHighContrast: (highContrast: boolean) => void;
  setHomeCardSize: (id: string, size: HomeCardSize) => void;
  resetHomeCardSizes: () => void;
  recordVisit: () => void;
  dismissInstall: () => void;
  /** Re-apply to the DOM (after hydration / system scheme change). */
  sync: () => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set, get) => {
      const apply = () =>
        applyPrefs(get().theme, get().depth, {
          textSize: get().textSize,
          highContrast: get().highContrast,
        });
      return {
        // Legacy default is dusk — never light-then-flip.
        theme: "dusk",
        resolvedTheme: "dusk",
        depth: true,
        textSize: "normal",
        highContrast: false,
        homeCardSizes: {},
        visits: 0,
        installDismissed: false,
        setTheme: (theme) => {
          set({ theme });
          set({ resolvedTheme: apply() });
        },
        toggleTheme: () => get().setTheme(get().resolvedTheme === "dusk" ? "light" : "dusk"),
        setDepth: (depth) => {
          set({ depth });
          apply();
        },
        toggleDepth: () => get().setDepth(!get().depth),
        setTextSize: (textSize) => {
          set({ textSize });
          apply();
        },
        setHighContrast: (highContrast) => {
          set({ highContrast });
          apply();
        },
        setHomeCardSize: (id, size) =>
          set((state) => ({ homeCardSizes: { ...state.homeCardSizes, [id]: size } })),
        resetHomeCardSizes: () => set({ homeCardSizes: {} }),
        recordVisit: () => set((state) => ({ visits: state.visits + 1 })),
        dismissInstall: () => set({ installDismissed: true }),
        sync: () => set({ resolvedTheme: apply() }),
      };
    },
    {
      name: PREFS_STORAGE_KEY,
      partialize: (state) => ({
        theme: state.theme,
        depth: state.depth,
        textSize: state.textSize,
        highContrast: state.highContrast,
        homeCardSizes: state.homeCardSizes,
        visits: state.visits,
        installDismissed: state.installDismissed,
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<PrefsState>;
        return {
          ...current,
          theme:
            stored.theme === "light" || stored.theme === "system" || stored.theme === "dusk"
              ? stored.theme
              : current.theme,
          depth: typeof stored.depth === "boolean" ? stored.depth : current.depth,
          textSize: sanitiseTextSize(stored.textSize),
          highContrast: stored.highContrast === true,
          homeCardSizes: sanitiseHomeCardSizes(stored.homeCardSizes),
          visits:
            typeof stored.visits === "number" && Number.isFinite(stored.visits)
              ? Math.max(0, Math.floor(stored.visits))
              : 0,
          installDismissed: stored.installDismissed === true,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.resolvedTheme = applyPrefs(state.theme, state.depth, {
            textSize: state.textSize,
            highContrast: state.highContrast,
          });
        }
      },
    },
  ),
);

/**
 * Wire prefs to the DOM once, from Providers: apply after hydration and
 * follow OS scheme changes while theme === "system". Returns a cleanup.
 */
export function initPrefs(): () => void {
  usePrefs.getState().sync();
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    if (usePrefs.getState().theme === "system") usePrefs.getState().sync();
  };
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
